import { tableHistoryManager } from "./history";
import { setColumnWidth, getTableCells, getTableInfo, getRowAndColumn } from "./structure";
import {
  fixedSizeInPixels,
  isFlexibleSize,
  isNestedTable,
  MIN_ROW_HEIGHT_PX,
  render,
  trackFloorPx,
} from "./table-renderer";
import { getSpan } from "./table-model";
import { fixedSizeToken, isFixedSize, measureTrack, screenScale, trackSizes } from "./track-measure";
import { hostCellOf } from "./current-table";
import {
  showResizeBoundaryHighlight,
  hideResizeBoundaryHighlight,
} from "./resize-boundary-highlight";
import { isBorderBrushModeActive } from "./border-brush";

interface DragState {
  isDragging: boolean;
  dragType: "row" | "column" | null;
  targetElement: HTMLElement | null;
  targetIndex: number;
  startX: number;
  startY: number;
  // The axis's size attribute when the drag began (null when absent), which undo
  // and a press that never became a drag put back.
  originalSizes: string | null;
  // The axis's sizes as read when the drag began, joined; a drag that leaves the
  // axis like this changed nothing.
  unchangedSizes: string;
  // The axis's sizes the drag works from: as stored, or, where the fixed tracks
  // are drawn smaller than stored, with each at its drawn size (see sizesAsDrawn).
  sizes: string[];
  hasStartedOperation: boolean;
  // The track's drawn size, in px, when the drag began; the drag adds to this.
  baseSize: number;
  // The smallest size, in px, the drag may give the track.
  minimum: number;
  // The largest size, in px, the drag may give the track (see growthLimit).
  limit: number;
  // Whether reaching the limit makes the track "fill" (see snapsToFill).
  fillsAtLimit: boolean;
  // Screen pixels per CSS pixel when the drag began (see screenScale).
  screenScale: number;
}

const IDLE_DRAG_STATE: DragState = {
  isDragging: false,
  dragType: null,
  targetElement: null,
  targetIndex: -1,
  startX: 0,
  startY: 0,
  originalSizes: null,
  unchangedSizes: "",
  sizes: [],
  hasStartedOperation: false,
  baseSize: 0,
  minimum: 0,
  limit: 0,
  fillsAtLimit: false,
  screenScale: 1,
};

// The smallest a drag makes a column, narrower than a "fill" column's floor.
const MIN_DRAGGED_COLUMN_WIDTH_PX = 50;
// The smallest a drag makes, or leaves, any row or column of a nested table.
// A nested table usually has little room, so it gets far less than a top-level
// table. This is enough that the track stays visible and its line can be
// grabbed, while the 5px band where a press grabs that line still covers less
// than half of the track's cells, so a double-click in one can enter the
// nested table. It limits drags only: the renderer gives a nested table's
// tracks no floor, so tables that nobody drags lay out as they always have.
const MIN_NESTED_DRAG_TRACK_PX = 12;

/**
 * The sizes, in px, a drag on this axis keeps to: `dragged`, the smallest it may
 * make the track it moves, and `others`, what it leaves each later "fill" or
 * "hug" track (the floor the renderer gives such a track in a top-level table).
 * In a nested table both are MIN_NESTED_DRAG_TRACK_PX.
 */
function dragMinimums(
  table: HTMLElement,
  type: "row" | "column",
): { dragged: number; others: number } {
  if (isNestedTable(table)) {
    return { dragged: MIN_NESTED_DRAG_TRACK_PX, others: MIN_NESTED_DRAG_TRACK_PX };
  }
  return {
    dragged: type === "column" ? MIN_DRAGGED_COLUMN_WIDTH_PX : MIN_ROW_HEIGHT_PX,
    others: trackFloorPx(table, type),
  };
}

interface ResizeInfo {
  type: "row" | "column";
  element: HTMLElement;
  currentValue: string;
  index: number;
  // The line a drag would move, in viewport coordinates: y for a row, x for a
  // column. Measured here so callers showing the highlight need not re-measure.
  boundary: number;
  table: HTMLElement;
}

/**
 * The largest size, in px, a drag may give a track. The line being dragged can
 * only take space from what lies after it: from where the track starts to the
 * table's far edge, less the gaps after it, the stored size of each later fixed
 * track, and the floor each later "fill" or "hug" track keeps (see
 * dragMinimums). Taking more would push the tracks past
 * the table's outline, or shrink a track before the line, moving a line the
 * drag never grabbed. So a track ending on the outline cannot grow at all.
 *
 * This assumes the container gives the table a definite size. A table whose
 * container sets no height has known unsolved problems: it is exactly as tall
 * as its rows, so it is always full and no row can be dragged taller.
 *
 * `end` is where the track ends on screen (the line being dragged) and `size`
 * its drawn size in CSS px, which together give where it starts.
 */
function growthLimit(
  table: HTMLElement,
  type: "row" | "column",
  index: number,
  scale: number,
  end: number,
  size: number,
  sizes: string[],
): number {
  const rect = table.getBoundingClientRect();
  const style = getComputedStyle(table);
  // The gap as laid out, which includes one set only through --gap.
  const gap = parseFloat(type === "column" ? style.columnGap : style.rowGap) || 0;
  const floor = dragMinimums(table, type).others;
  const start = end - size * scale;
  const farEdge = type === "column" ? rect.right : rect.bottom;
  let space = (farEdge - start) / scale - gap * (sizes.length - 1 - index);
  for (let i = index + 1; i < sizes.length; i++) {
    const px = fixedSizeInPixels(sizes[i]);
    if (px !== null) space -= px;
    else if (isFlexibleSize(sizes[i])) space -= floor;
  }
  return space;
}

/** The attribute that stores an axis's track sizes. */
function sizesAttribute(type: "row" | "column"): string {
  return type === "column" ? "data-column-widths" : "data-row-heights";
}

/**
 * The sizes a drag on this axis works from. Where the fixed tracks add up to
 * more than the table, they are all drawn smaller than stored, in proportion;
 * a drag that changed one of them would make the others share the table out
 * afresh, so other lines would move while the grabbed one stayed put. So each
 * fixed track is given its drawn size, and what is stored then matches what is
 * seen. Rows keep three decimals of a millimetre, so they still add up to the
 * table. Otherwise the stored sizes are used as they are.
 */
function sizesAsDrawn(table: HTMLElement, type: "row" | "column", scale: number): string[] {
  const sizes = trackSizes(table, type);
  const drawn = sizes.map((size, i) =>
    isFixedSize(size) ? measureTrack(table, type, i, scale) : null,
  );
  const shrunk = sizes.some((size, i) => {
    const px = fixedSizeInPixels(size);
    return px !== null && drawn[i]! < px - 0.5;
  });
  if (!shrunk) return sizes;
  return sizes.map((size, i) => (drawn[i] === null ? size : fixedSizeToken(type, drawn[i]!, 3)));
}

/**
 * Whether a drag that takes this track to its limit makes it "fill": when it is
 * the last track and every other track is fixed. It then reaches the table's
 * edge and stays there when the container's size changes. (With a "fill" or
 * "hug" track elsewhere, that track would take a share of the space at once, and
 * the dragged line would jump back from the edge.)
 */
function snapsToFill(table: HTMLElement, type: "row" | "column", index: number): boolean {
  const sizes = trackSizes(table, type);
  return (
    index === sizes.length - 1 &&
    sizes.every((size, i) => i === index || isFixedSize(size))
  );
}

export class DragToResize {
  private attachedTables = new Set<HTMLElement>();
  // The one element whose inline cursor we last set, so we can clear it when the
  // hover moves on instead of leaving stale cursor styles all over the content.
  private cursorStyledElement: HTMLElement | null = null;
  private dragState: DragState = { ...IDLE_DRAG_STATE };

  /**
   * Attach interactive UI handlers to a table element and register with table-history
   */
  attach(div: HTMLElement): void {
    if (this.attachedTables.has(div)) {
      return; // Already attached
    }

    this.attachedTables.add(div);

    div.addEventListener("mousemove", this.updateCursorOnMouseMove);
    div.addEventListener("mousedown", this.handleMouseDown);
    div.addEventListener("dblclick", this.handleDoubleClick);
    div.addEventListener("mouseleave", this.handleMouseLeave);

    // Add global mouse move and up listeners for dragging
    document.addEventListener("mousemove", this.handleGlobalMouseMove);
    document.addEventListener("mouseup", this.handleGlobalMouseUp);
  }

  /**
   * Detach interactive UI handlers from a table element and unregister from table-history
   */
  detach(div: HTMLElement): void {
    if (!this.attachedTables.has(div)) {
      return; // Not attached
    }

    this.attachedTables.delete(div);
    tableHistoryManager.detachTable(div); // Remove event listeners
    // A table removed while the pointer rests in its edge band fires no
    // mouseleave, so the line would otherwise stay painted over whatever
    // replaces it.
    this.setHoverCursor(null, null);
    hideResizeBoundaryHighlight();
    div.removeEventListener("mousemove", this.updateCursorOnMouseMove);
    div.removeEventListener("mousedown", this.handleMouseDown);
    div.removeEventListener("dblclick", this.handleDoubleClick);
    div.removeEventListener("mouseleave", this.handleMouseLeave);

    // A drag on the table being detached can never see its mouseup, so end it
    // here: otherwise the drag state stays live (pointing at a removed element)
    // and the latched body cursor is never released.
    if (
      this.dragState.isDragging &&
      (this.dragState.targetElement === div ||
        div.contains(this.dragState.targetElement) ||
        this.attachedTables.size === 0)
    ) {
      this.cancelDrag();
    }

    // If no tables are attached, remove global listeners
    if (this.attachedTables.size === 0) {
      document.removeEventListener("mousemove", this.handleGlobalMouseMove);
      document.removeEventListener("mouseup", this.handleGlobalMouseUp);
    }
  }

  /**
   * Which resize a press at this point would begin, or null for none.
   *
   * The two methods here are for a host that gets the press before the table
   * does, and whose own layer may be painted over the table so that the press
   * never reaches it at all: Bloom listens on an ancestor in the capture phase,
   * and its Comical canvas covers the table. Such a host asks this on each
   * mouse move to show the resize cursor, and calls beginResizeAtPoint on a
   * press. They work from the point rather than the event's target, since the
   * target is whatever the host has painted on top.
   */
  resizeEdgeAtPoint(event: MouseEvent): "row" | "column" | null {
    // During a drag the pointer leaves the edge band at once; the drag's own
    // move handler keeps the line on the track being resized, so do not let the
    // host's per-move call hide it or draw it at some other cell.
    if (this.dragState.isDragging) return this.dragState.dragType;
    const resizeInfo = this.getResizeInfoAtPoint(event);
    // The host draws its own cursor, but the boundary line is ours to show, so a
    // host asking this on every mouse move gets the highlight without asking for it.
    if (resizeInfo)
      showResizeBoundaryHighlight(resizeInfo.table, resizeInfo.type, resizeInfo.boundary);
    else hideResizeBoundaryHighlight();
    return resizeInfo ? resizeInfo.type : null;
  }

  /**
   * Begin a row or column resize at this point, as a press on the table itself
   * would; the document-level handlers here carry it through. Answers whether a
   * resize began, so the host can leave the press alone when it did not.
   */
  beginResizeAtPoint(event: MouseEvent): boolean {
    const resizeInfo = this.getResizeInfoAtPoint(event);
    if (!resizeInfo) {
      return false;
    }
    this.startResize(resizeInfo, event);
    return true;
  }

  private getResizeInfoAtPoint(event: MouseEvent) {
    if (this.attachedTables.size === 0) {
      return null; // nothing on this page to resize
    }
    const target = event.target as HTMLElement | null;
    const cell =
      target?.closest?.<HTMLElement>(".bloom-cell") ??
      (target?.ownerDocument ?? document)
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => element.classList.contains("bloom-cell"));
    if (!cell) {
      return null;
    }
    return this.getResizeInfo(cell as HTMLElement, event);
  }

  private updateCursorOnMouseMove = (event: MouseEvent): void => {
    // Border Brush claims the same bands at a cell's right and bottom edges,
    // and it owns them while it runs: a resize cursor there would promise a
    // drag that the brush's own handlers swallow.
    if (isBorderBrushModeActive()) return;
    if (this.dragState.isDragging) {
      // If dragging, the cursor is already set and latched, so do nothing here.
      return;
    }
    const target = event.target as HTMLElement; // the element that triggered the event, which could be a child of a cell

    const resizeInfo = this.getResizeInfo(target, event);

    if (resizeInfo) {
      // Note: deliberately no stopPropagation() here. Setting a cursor needs no
      // exclusivity, and swallowing the move would starve the document-level
      // listeners that ProximityDiv and the proximity gate use to track the
      // pointer, freezing them whenever the cursor sat in a cell's edge band.
      this.setHoverCursor(target, resizeInfo.type === "row" ? "ns-resize" : "ew-resize");
      showResizeBoundaryHighlight(resizeInfo.table, resizeInfo.type, resizeInfo.boundary);
    } else {
      this.setHoverCursor(null, null);
      hideResizeBoundaryHighlight();
    }
  };

  /**
   * Put a resize cursor on one element, clearing whatever element we last put
   * one on. Pass (null, null) to clear without setting a new one, so elements
   * we merely passed over do not keep an inline cursor style (which would
   * otherwise end up in saved content).
   */
  private setHoverCursor(element: HTMLElement | null, cursor: string | null): void {
    if (this.cursorStyledElement && this.cursorStyledElement !== element) {
      this.cursorStyledElement.style.removeProperty("cursor");
      this.cursorStyledElement = null;
    }
    if (!element) {
      return;
    }
    if (cursor) {
      element.style.cursor = cursor;
      this.cursorStyledElement = element;
    } else {
      element.style.removeProperty("cursor");
      this.cursorStyledElement = null;
    }
  }
  private handleMouseDown = (event: MouseEvent): void => {
    // See updateCursorOnMouseMove: a press in an edge band paints while the
    // brush is loaded, and must not start a resize drag.
    if (isBorderBrushModeActive()) return;
    const target = event.target as HTMLElement;
    const resizeInfo = this.getResizeInfo(target, event);

    if (resizeInfo) {
      event.preventDefault();
      event.stopPropagation();
      this.startResize(resizeInfo, event);
    }
  };

  private startResize(
    resizeInfo: ResizeInfo,
    event: MouseEvent,
  ): void {
    {
      if (resizeInfo.type === "column") {
        document.body.style.cursor = "ew-resize"; // Latch cursor
      } else if (resizeInfo.type === "row") {
        document.body.style.cursor = "ns-resize"; // Latch cursor
        // Mark active row being resized so UI can reflect this row
        try {
          resizeInfo.element.setAttribute("data-ui-active-row-index", String(resizeInfo.index));
        } catch {}
      }
      // The drag starts from the size the track is drawn at, which is less than
      // its stored size while the fixed tracks are shrunk to fit the table.
      const scale = screenScale(resizeInfo.table);
      const baseSize = measureTrack(resizeInfo.table, resizeInfo.type, resizeInfo.index, scale);
      const sizes = sizesAsDrawn(resizeInfo.table, resizeInfo.type, scale);
      const limit = growthLimit(
        resizeInfo.table,
        resizeInfo.type,
        resizeInfo.index,
        scale,
        resizeInfo.boundary,
        baseSize,
        sizes,
      );
      // Where the tracks after the line already overflow, the limit is behind the
      // track's edge and reaching it means nothing.
      const limitIsAhead = limit >= baseSize - 0.5;
      this.dragState = {
        isDragging: true,
        dragType: resizeInfo.type,
        targetElement: resizeInfo.element,
        targetIndex: resizeInfo.index,
        startX: event.clientX,
        startY: event.clientY,
        originalSizes: resizeInfo.table.getAttribute(sizesAttribute(resizeInfo.type)),
        unchangedSizes: trackSizes(resizeInfo.table, resizeInfo.type).join(","),
        sizes,
        hasStartedOperation: false,
        baseSize,
        // A drag never moves a track the opposite way from the pointer: one
        // already smaller than the minimum is not widened by narrowing it, and
        // one already past the limit may shrink, but not grow.
        minimum: Math.min(dragMinimums(resizeInfo.table, resizeInfo.type).dragged, baseSize),
        limit: limitIsAhead ? limit : baseSize,
        fillsAtLimit:
          limitIsAhead && snapsToFill(resizeInfo.table, resizeInfo.type, resizeInfo.index),
        screenScale: scale,
      };
    }
  }

  private handleMouseLeave = (event: MouseEvent): void => {
    // mouseleave does not bubble, so event.target is the table div itself; the
    // element we actually styled may be a content node inside a cell.
    this.setHoverCursor(null, null);
    hideResizeBoundaryHighlight();
    (event.target as HTMLElement).style.removeProperty("cursor");
  };

  private handleGlobalMouseMove = (event: MouseEvent): void => {
    if (!this.dragState.isDragging || !this.dragState.targetElement) {
      return;
    }

    event.preventDefault();

    // Start operation on first significant movement
    if (!this.dragState.hasStartedOperation) {
      const deltaX = Math.abs(event.clientX - this.dragState.startX);
      const deltaY = Math.abs(event.clientY - this.dragState.startY);

      if (deltaX > 3 || deltaY > 3) {
        this.dragState.hasStartedOperation = true;
      }
    }

    // The pointer moves in screen pixels; the sizes are CSS pixels.
    const deltaX = (event.clientX - this.dragState.startX) / this.dragState.screenScale;
    const deltaY = (event.clientY - this.dragState.startY) / this.dragState.screenScale;

    // The table is always its container's size (bloom-table.css), so resizing a
    // track never moves the table, and the line follows the pointer one for one.
    if (this.dragState.dragType === "column") {
      this.updateTrackPreview(this.dragState.targetElement, deltaX);
    } else if (this.dragState.dragType === "row") {
      this.updateTrackPreview(this.dragState.targetElement, deltaY);
    }

    // The hovered cell's rect is stale as soon as the track moves, so the line
    // has to be measured again from the track being dragged.
    this.updateHighlightForDrag();
  };

  /**
   * Put the boundary line back on the edge of the track the drag is moving,
   * after the preview has re-laid the table out. Hides it when no cell of that
   * track has a measurable rect.
   */
  private updateHighlightForDrag(): void {
    const table = this.dragState.targetElement;
    const type = this.dragState.dragType;
    const index = this.dragState.targetIndex;
    if (!table || !type) return;
    let boundary: number | null = null;
    try {
      // Cells sit in row-major order, one per grid slot (covered slots keep a
      // hidden cell), so a cell's position follows from its index and the
      // column count; asking getRowAndColumn per cell would walk the table
      // once per cell on every mouse move.
      const columnCount = getTableInfo(table).columnCount;
      const cells = getTableCells(table);
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (cell.classList.contains("bloom-skip")) continue;
        const spanX = Math.max(1, parseInt(cell.getAttribute("data-span-x") || "1", 10) || 1);
        const spanY = Math.max(1, parseInt(cell.getAttribute("data-span-y") || "1", 10) || 1);
        const row = Math.floor(i / columnCount);
        const column = i % columnCount;
        const ends = type === "row" ? row + spanY - 1 : column + spanX - 1;
        if (ends !== index) continue;
        const rect = cell.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        boundary = type === "row" ? rect.bottom : rect.right;
        break;
      }
    } catch {
      boundary = null;
    }
    if (boundary == null) hideResizeBoundaryHighlight();
    else showResizeBoundaryHighlight(table, type, boundary);
  }

  private handleGlobalMouseUp = (): void => {
    if (this.dragState.isDragging && this.dragState.hasStartedOperation) {
      // Commit the operation through table-history
      this.commitResizeOperation();
    } else if (this.dragState.isDragging && this.dragState.targetElement) {
      // A press that moved too little to be a drag writes nothing, though the
      // preview may already have written sizes.
      this.restoreSizes(
        this.dragState.targetElement,
        this.dragState.dragType!,
        this.dragState.originalSizes,
      );
    }
    this.cancelDrag();
  };

  /**
   * End the current drag without committing: clear the active-row marker, drop
   * the drag state and release the latched body cursor.
   */
  private cancelDrag(): void {
    // Clear active row marker if any
    try {
      if (this.dragState.dragType === "row" && this.dragState.targetElement) {
        this.dragState.targetElement.removeAttribute("data-ui-active-row-index");
      }
    } catch {}
    this.resetDragState();
    this.setHoverCursor(null, null);
    hideResizeBoundaryHighlight();
    document.body.style.cursor = "default"; // Release cursor
  }
  private commitResizeOperation(): void {
    const table = this.dragState.targetElement;
    const operationType = this.dragState.dragType;
    if (!table || !operationType) return;

    // Capture these values from the current drag state for the undo closure
    const capturedOriginalSizes = this.dragState.originalSizes;
    const capturedTargetIndex = this.dragState.targetIndex;

    // A drag that ends where it began, or that only pulled against the limit,
    // changed nothing and leaves nothing to undo.
    const finalSizes = trackSizes(table, operationType);
    if (finalSizes.join(",") === this.dragState.unchangedSizes) return;

    const description = {
      label: operationType === "column" ? "Resize Column" : "Resize Row",
      detail: `${operationType} ${capturedTargetIndex + 1} to ${finalSizes[capturedTargetIndex]}`,
    };
    // The preview has already written the new sizes; the entry records them.
    const performOperation = () => {};
    // Every size on the axis, since the drag may have stored the others as drawn.
    const undoOperation = (tableElement: HTMLElement) =>
      this.restoreSizes(tableElement, operationType, capturedOriginalSizes);

    tableHistoryManager.addHistoryEntry(table, description, performOperation, undoOperation);
  }

  /**
   * The size token the dragged track gets for a drag of `delta` px: its drawn
   * size at the start plus the delta, no smaller than a usable minimum and no
   * bigger than the limit, so pulling past the point where the table is full
   * changes nothing. Reaching the limit makes a track that fillsAtLimit "fill".
   * Null when the track keeps the size it began with.
   */
  private draggedSizeToken(delta: number): string | null {
    const state = this.dragState;
    const size = Math.min(state.limit, Math.max(state.minimum, state.baseSize + delta));
    // Unchanged first: a track that began at its limit has not been dragged
    // there, and keeps its value when the drag comes back to where it started.
    if (Math.abs(size - state.baseSize) < 0.5) return null;
    if (state.fillsAtLimit && size >= state.limit - 0.5) return "fill";
    // Columns are stored in px, rows in mm.
    return fixedSizeToken(state.dragType!, size);
  }

  /**
   * Write the dragged track's size for a drag of `delta` px, and redraw the
   * table. While the track keeps the size it began with, the axis keeps its
   * stored sizes, even where the drag would store the others as drawn.
   */
  private updateTrackPreview(table: HTMLElement, delta: number): void {
    const type = this.dragState.dragType!;
    const sizes = [...this.dragState.sizes];
    const index = this.dragState.targetIndex;
    if (index < 0 || index >= sizes.length) return;
    const token = this.draggedSizeToken(delta);
    if (token === null) {
      this.restoreSizes(table, type, this.dragState.originalSizes);
      return;
    }
    sizes[index] = token;
    table.setAttribute(sizesAttribute(type), sizes.join(","));
    render(table);
  }

  /**
   * Put an axis's size attribute back as it was (null: absent), and redraw the
   * table, since the attribute alone does not update the layout.
   */
  private restoreSizes(table: HTMLElement, type: "row" | "column", sizes: string | null): void {
    if (sizes === null) table.removeAttribute(sizesAttribute(type));
    else table.setAttribute(sizesAttribute(type), sizes);
    render(table);
  }

  private resetDragState(): void {
    this.dragState = { ...IDLE_DRAG_STATE };
  }
  /** Which resize a press at this point on `target` would begin, or null for none. */
  private getResizeInfo(target: HTMLElement, event: MouseEvent): ResizeInfo | null {
    const cell = target.closest<HTMLElement>(".bloom-cell");
    if (!cell) {
      return null;
    }

    const rect = cell.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const edgeThreshold = 5; // pixels from edge to trigger resize
    // Only a cell's bottom and right edges are bands; its top and left edges are
    // the bottom and right of its neighbours.
    const bottom =
      y >= rect.height - edgeThreshold && y <= rect.height
        ? this.resizeInfoForEdge(cell, "bottom")
        : null;
    const right =
      x >= rect.width - edgeThreshold && x <= rect.width
        ? this.resizeInfoForEdge(cell, "right")
        : null;
    if (!bottom || !right) return bottom ?? right;
    // Near both a row line and a column line: usually the row wins. The two can
    // belong to different tables where a nested table's column divider ends on
    // the nested table's bottom edge. That edge lies on the host cell's bottom,
    // so it resolves to a row line of the outer table, while the divider is a
    // column line of the nested table. At that junction the nested table's
    // column wins, so the press resizes the column it was aimed at.
    return bottom.table !== right.table && bottom.table.contains(right.table) ? right : bottom;
  }

  /**
   * The resize that the bottom or right edge of `cell` offers, or null for none.
   *
   * Every such edge may be dragged, the table's outline included: a drag can
   * never make the tracks bigger than the table (see growthLimit), so at the
   * outline of a full table it can only shrink the last track.
   *
   * A nested table fills its host cell, so an edge on the nested table's own
   * outline lies on the host cell's edge on the same side: the two are one line.
   * Only the table holding the cell can move that line (the nested table always
   * fills the cell), so the edge is asked of the host cell in turn. That applies
   * only to the edge of the nested table's last row or column: an earlier line
   * that lies on the outline because the tracks after it are 0px wide or high is
   * still the nested table's, so dragging it brings those tracks back.
   */
  private resizeInfoForEdge(cell: HTMLElement, side: "bottom" | "right"): ResizeInfo | null {
    const table = cell.closest<HTMLElement>(".bloom-table");
    if (!table) {
      throw new Error("resizeInfoForEdge: Could not find parent table.");
    }
    const rect = cell.getBoundingClientRect();
    // A merged cell's rect covers several tracks, so its visible right/bottom
    // edge belongs to the last track it covers, not the one it starts in.
    const { row: startRow, column: startColumn } = getRowAndColumn(table, cell);
    const span = getSpan(cell);
    const type = side === "bottom" ? "row" : "column";
    const index = side === "bottom" ? startRow + span.y - 1 : startColumn + span.x - 1;
    // Sizes are stored on the table, not on individual cells. A row the table
    // stores no height for hugs its content.
    const sizes = trackSizes(table, type);

    const hostCell = hostCellOf(table);
    if (hostCell && index >= sizes.length - 1) {
      const tableRect = table.getBoundingClientRect();
      const outlineTolerance = 1; // sub-pixel layout and rounding
      const onOutline =
        side === "bottom"
          ? rect.bottom >= tableRect.bottom - outlineTolerance
          : rect.right >= tableRect.right - outlineTolerance;
      if (onOutline) return this.resizeInfoForEdge(hostCell, side);
    }

    if (type === "column" && index >= sizes.length) return null;
    return {
      type,
      element: table,
      currentValue: sizes[index] ?? "hug",
      index,
      boundary: side === "bottom" ? rect.bottom : rect.right,
      table,
    };
  }

  private handleDoubleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement;

    const resizeInfo = this.getResizeInfo(target, event);
    if (resizeInfo && resizeInfo.type === "row") {
      event.preventDefault();
      event.stopPropagation();

      const tableElement = resizeInfo.element; // This is the table element
      const rowIndex = resizeInfo.index;
      const currentRowHeights = tableElement.getAttribute("data-row-heights") || "";
      const rowHeights = currentRowHeights.split(",");
      const currentHeight = rowIndex < rowHeights.length ? rowHeights[rowIndex] : "hug";

      const description = {
        label: "Auto-size Row",
        detail: `row ${rowIndex + 1} to hug its contents`,
      };

      const performOperation = () => {
        const currentRowHeights = tableElement.getAttribute("data-row-heights") || "";
        const rowHeights = currentRowHeights.split(",");
        if (rowIndex >= 0 && rowIndex < rowHeights.length) {
          rowHeights[rowIndex] = "hug";
          tableElement.setAttribute("data-row-heights", rowHeights.join(","));
        }
        render(tableElement);
      };

      const undoOperation = (tableElement: HTMLElement) => {
        const currentRowHeights = tableElement.getAttribute("data-row-heights") || "";
        const rowHeights = currentRowHeights.split(",");
        if (rowIndex >= 0 && rowIndex < rowHeights.length) {
          rowHeights[rowIndex] = currentHeight;
          tableElement.setAttribute("data-row-heights", rowHeights.join(","));
        }
        render(tableElement);
      };

      tableHistoryManager.addHistoryEntry(tableElement, description, performOperation, undoOperation);
    } else if (resizeInfo && resizeInfo.type === "column") {
      event.preventDefault();
      event.stopPropagation();

      const table = resizeInfo.element;
      if (!table) {
        console.warn("HandleDoubleClick: Could not find parent table.");
        return;
      }

      const columnIndex = resizeInfo.index;
      const currentWidths = table.getAttribute("data-column-widths") || "";
      const widthArray = currentWidths.split(",");
      const currentWidth = columnIndex < widthArray.length ? widthArray[columnIndex] : "hug";

      const description = {
        label: "Auto-size Column",
        detail: `column ${columnIndex + 1} to hug its contents`,
      };

      const performOperation = () => {
        setColumnWidth(table, columnIndex, "hug");
        render(table);
      };

      const undoOperation = (tableElement: HTMLElement) => {
        const currentWidths = tableElement.getAttribute("data-column-widths") || "";
        const widthArray = currentWidths.split(",");
        if (columnIndex >= 0 && columnIndex < widthArray.length) {
          widthArray[columnIndex] = currentWidth;
          tableElement.setAttribute("data-column-widths", widthArray.join(","));
        }
        render(tableElement);
      };

      tableHistoryManager.addHistoryEntry(table, description, performOperation, undoOperation);
    }
  };
}

// Export a singleton instance
export const dragToResize = new DragToResize();

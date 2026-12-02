import { tableHistoryManager } from "./history";
import { setColumnWidth, getTableCells, getTableInfo, getRowAndColumn } from "./structure";
import { fixedSizeInPixels, PX_PER_MM, render } from "./table-renderer";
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
  originalValue: string;
  hasStartedOperation: boolean;
  baseDimension?: number; // Store the original width/height for "hug" values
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

function formatMm(px: number): string {
  const mm = px / PX_PER_MM;
  // one decimal place like "2.1mm"
  return `${mm.toFixed(1)}mm`;
}

export class DragToResize {
  private attachedTables = new Set<HTMLElement>();
  // The one element whose inline cursor we last set, so we can clear it when the
  // hover moves on instead of leaving stale cursor styles all over the content.
  private cursorStyledElement: HTMLElement | null = null;
  private dragState: DragState = {
    isDragging: false,
    dragType: null,
    targetElement: null,
    targetIndex: -1,
    startX: 0,
    startY: 0,
    originalValue: "",
    hasStartedOperation: false,
    baseDimension: undefined,
  };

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
      this.dragState = {
        isDragging: true,
        dragType: resizeInfo.type,
        targetElement: resizeInfo.element,
        targetIndex: resizeInfo.index,
        startX: event.clientX,
        startY: event.clientY,
        originalValue: resizeInfo.currentValue,
        hasStartedOperation: false,
        // Measure the current size whenever the stored value is not a length we
        // can parse ("hug", "fill", a percentage, an empty entry); otherwise the
        // preview would have nothing to add the drag delta to.
        baseDimension:
          fixedSizeInPixels(resizeInfo.currentValue) === null
            ? resizeInfo.type === "column"
              ? this.getCurrentColumnWidth(resizeInfo.element, resizeInfo.index)
              : this.getCurrentRowHeight(resizeInfo.element, resizeInfo.index)
            : undefined,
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

    const deltaX = event.clientX - this.dragState.startX;
    const deltaY = event.clientY - this.dragState.startY;

    if (this.dragState.dragType === "column") {
      let effectiveDeltaX = deltaX;
      const table = this.dragState.targetElement;
      if (table.parentElement) {
        const parentStyle = window.getComputedStyle(table.parentElement);
        // When the table is centered horizontally, a change in its width will cause its left position to shift.
        // This makes the column divider the user is dragging move at a different speed than the mouse cursor.
        // To compensate for this, we check if the parent is a flex container that centers the table.
        // If so, we double the horizontal delta of the mouse movement. This is a heuristic that works
        // for the common case of `display: flex; justify-content: center;`.
        if (parentStyle.display === "flex" && parentStyle.justifyContent === "center") {
          effectiveDeltaX *= 2;
        }
      }
      this.updateColumnWidthPreview(this.dragState.targetElement, effectiveDeltaX);
    } else if (this.dragState.dragType === "row") {
      this.updateRowHeightPreview(this.dragState.targetElement, deltaY);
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
    //console.info("commitResizeOperation: Invoked.");
    if (!this.dragState.targetElement || !this.dragState.dragType) {
      //console.info("commitResizeOperation: Missing targetElement or dragType.");
      return;
    }

    const table =
      this.dragState.dragType === "column"
        ? this.dragState.targetElement
        : this.findParentTable(this.dragState.targetElement, false);
    if (!table) {
      console.warn("CommitResizeOperation: Could not find parent table.");
      return;
    }

    const operationType = this.dragState.dragType;
    const targetElement = this.dragState.targetElement; // This is the table for column, row for row resize

    // Capture these values from the current drag state for the undo closure
    const capturedOriginalValue = this.dragState.originalValue;
    const capturedTargetIndex = this.dragState.targetIndex;

    let description: { label: string; detail: string };
    let performOperation: () => void;
    let undoOperation: (tableElement: HTMLElement, prevState: import("./history").TableState) => void;

    if (operationType === "column") {
      const newWidth = this.calculateFinalColumnWidth(targetElement); // targetElement is table here
      description = {
        label: "Resize Column",
        detail: `column ${capturedTargetIndex + 1} to ${newWidth}`,
      };

      performOperation = () => {
        const currentWidths = targetElement.getAttribute("data-column-widths") || "";
        const widthArray = currentWidths.split(",");
        if (capturedTargetIndex >= 0 && capturedTargetIndex < widthArray.length) {
          widthArray[capturedTargetIndex] = newWidth;
          targetElement.setAttribute("data-column-widths", widthArray.join(","));
        }
      };
      undoOperation = (tableElement) => {
        // We need to revert the specific column to its capturedOriginalValue.
        const currentWidths = tableElement.getAttribute("data-column-widths") || "";
        const columnWidthsArray = currentWidths.split(",");
        if (capturedTargetIndex >= 0 && capturedTargetIndex < columnWidthsArray.length) {
          columnWidthsArray[capturedTargetIndex] = capturedOriginalValue; // Use the value from before drag
        }
        tableElement.setAttribute("data-column-widths", columnWidthsArray.join(","));
        // Re-render so the CSS table template reflects the reverted width (the
        // data attribute alone does not update the visual layout).
        render(tableElement);
      };
    } else if (operationType === "row") {
      const tableElement = targetElement; // targetElement is the table for row resizing
      const currentRowHeights = tableElement.getAttribute("data-row-heights") || "";
      const rowHeights = currentRowHeights.split(",");
      const newHeight = rowHeights[capturedTargetIndex] || "hug";

      description = {
        label: "Resize Row",
        detail: `row ${capturedTargetIndex + 1} to ${newHeight}`,
      };

      performOperation = () => {
        // The height is already set during preview, so nothing to do here
      };

      undoOperation = (tableElement: HTMLElement) => {
        // Restore the specific row height to its original value
        const currentRowHeights = tableElement.getAttribute("data-row-heights") || "";
        const rowHeights = currentRowHeights.split(",");
        if (capturedTargetIndex >= 0 && capturedTargetIndex < rowHeights.length) {
          rowHeights[capturedTargetIndex] = capturedOriginalValue;
          tableElement.setAttribute("data-row-heights", rowHeights.join(","));
        }
        // Re-render so the CSS table template reflects the reverted height.
        render(tableElement);
      };
    } else {
      throw new Error(
        `Unsupported drag type: ${this.dragState.dragType}. Expected 'row' or 'column'.`,
      );
    }

    tableHistoryManager.addHistoryEntry(table, description, performOperation, undoOperation);
  }

  private calculateFinalColumnWidth(table: HTMLElement): string {
    const currentWidths = table.getAttribute("data-column-widths") || "";
    const widthArray = currentWidths.split(",");

    // Get the current temporary width that was set during preview
    if (this.dragState.targetIndex < widthArray.length) {
      return widthArray[this.dragState.targetIndex];
    }
    return "hug";
  }
  private updateColumnWidthPreview(table: HTMLElement, deltaX: number): void {
    const currentWidths = table.getAttribute("data-column-widths") || "";
    const widthArray = currentWidths.split(",");

    // Get the base width (original width when dragging started). The stored
    // value may be px or mm; "hug", "fill" and anything else unparseable use the
    // width measured at drag start.
    const parsedBase = fixedSizeInPixels(this.dragState.originalValue);
    const baseWidth =
      parsedBase ??
      this.dragState.baseDimension ??
      this.getCurrentColumnWidth(table, this.dragState.targetIndex);

    // Apply the delta to the base width
    const newWidth = Math.max(50, baseWidth + deltaX);

    if (this.dragState.targetIndex < widthArray.length) {
      widthArray[this.dragState.targetIndex] = `${newWidth}px`;
      table.setAttribute("data-column-widths", widthArray.join(","));

      // Re-render the table to update the visual layout during drag
      render(table);
    }
  }
  private updateRowHeightPreview(table: HTMLElement, deltaY: number): void {
    // Get the base height (original height when dragging started); px and mm are
    // parsed, anything else falls back to the height measured at drag start.
    const parsedBase = fixedSizeInPixels(this.dragState.originalValue);
    const baseHeight =
      parsedBase ??
      this.dragState.baseDimension ??
      this.getCurrentRowHeight(table, this.dragState.targetIndex);

    // Apply the delta to the base height
    const newHeightPx = Math.max(20, baseHeight + deltaY);

    // Update the row height in the table's data-row-heights attribute
    const currentRowHeights = table.getAttribute("data-row-heights") || "";
    let rowHeights = currentRowHeights ? currentRowHeights.split(",") : [];

    // Ensure the array has an entry for each table row
    try {
      const info = getTableInfo(table);
      const needed = info.rowCount;
      if (rowHeights.length < needed) {
        rowHeights = rowHeights.concat(Array(needed - rowHeights.length).fill("hug"));
      }
    } catch {}

    if (this.dragState.targetIndex >= 0 && this.dragState.targetIndex < rowHeights.length) {
      // Store in mm for rows
      rowHeights[this.dragState.targetIndex] = formatMm(newHeightPx);
      table.setAttribute("data-row-heights", rowHeights.join(","));

      // Re-render the table to update the visual layout during drag
      render(table);
    }
  }
  private resetDragState(): void {
    this.dragState = {
      isDragging: false,
      dragType: null,
      targetElement: null,
      targetIndex: -1,
      startX: 0,
      startY: 0,
      originalValue: "",
      hasStartedOperation: false,
      baseDimension: undefined,
    };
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
    // Near both: the line of the inner table wins, as at the foot of a nested
    // table's column divider, whose bottom is handed out to the table holding
    // it; between two lines of one table, the row does.
    return bottom.table !== right.table && bottom.table.contains(right.table) ? right : bottom;
  }

  /**
   * The resize that the bottom or right edge of `cell` offers, or null for none.
   *
   * The table's size is its container's (bloom-table.css makes it 100% each
   * way), so the table's outline is not something a drag may move. An edge is on
   * the outline when it lies on the table's own box, which is a matter of where
   * it is, not of which track it ends: rows that hug their text, or fixed tracks
   * that add up to less than the table, end short of the box, and the last of
   * them is then a line inside the table that may be dragged.
   *
   * A nested table fills its host cell, so its outline is the host cell's edge on
   * the same side, which may be a boundary between tracks of the table that holds
   * it; that is asked of the host cell in turn.
   */
  private resizeInfoForEdge(cell: HTMLElement, side: "bottom" | "right"): ResizeInfo | null {
    const table = cell.closest<HTMLElement>(".bloom-table");
    if (!table) {
      throw new Error("resizeInfoForEdge: Could not find parent table.");
    }
    const rect = cell.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const outlineTolerance = 1; // sub-pixel layout and rounding
    const onOutline =
      side === "bottom"
        ? rect.bottom >= tableRect.bottom - outlineTolerance
        : rect.right >= tableRect.right - outlineTolerance;
    if (onOutline) {
      const hostCell = hostCellOf(table);
      return hostCell ? this.resizeInfoForEdge(hostCell, side) : null;
    }

    // A merged cell's rect covers several tracks, so its visible right/bottom
    // edge belongs to the last track it covers, not the one it starts in.
    const { row: startRow, column: startColumn } = getRowAndColumn(table, cell);
    if (side === "bottom") {
      const spanY = Math.max(1, parseInt(cell.getAttribute("data-span-y") || "1", 10) || 1);
      const rowIndex = startRow + spanY - 1;
      if (rowIndex < 0) return null;
      // Row heights are stored on the table, not on individual cells.
      const rowHeights = (table.getAttribute("data-row-heights") || "").split(",");
      return {
        type: "row",
        element: table,
        currentValue: rowIndex < rowHeights.length ? rowHeights[rowIndex] : "hug",
        index: rowIndex,
        boundary: rect.bottom,
        table,
      };
    }
    const spanX = Math.max(1, parseInt(cell.getAttribute("data-span-x") || "1", 10) || 1);
    const columnIndex = startColumn + spanX - 1;
    const widthArray = (table.getAttribute("data-column-widths") || "").split(",");
    if (columnIndex >= widthArray.length) return null;
    return {
      type: "column",
      element: table,
      currentValue: widthArray[columnIndex] || "hug",
      index: columnIndex,
      boundary: rect.right,
      table,
    };
  }

  private findParentTable(row: HTMLElement, _verbose: boolean): HTMLElement | null {
    return row.closest<HTMLElement>(".bloom-table") || null;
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
  private getCurrentColumnWidth(table: HTMLElement, columnIndex: number): number {
    // Force layout to ensure we get current measurements
    table.offsetHeight;

    // Try to get the width from a cell in the target column
    const tableInfo = getTableInfo(table);

    if (tableInfo.rowCount > 0 && columnIndex < tableInfo.columnCount) {
      try {
        const cells = getTableCells(table);
        const targetCellIndex = columnIndex; // First row, target column

        if (targetCellIndex < cells.length) {
          const cellElement = cells[targetCellIndex];
          const rect = cellElement.getBoundingClientRect();
          return rect.width;
        }
      } catch (error) {
        console.warn("Could not get cell width, falling back to computed style");
      }
    }

    // Fallback: get width from computed table template
    const computedStyle = window.getComputedStyle(table);
    const gridTemplateColumns = computedStyle.gridTemplateColumns;

    if (gridTemplateColumns && gridTemplateColumns !== "none") {
      const columnWidths = gridTemplateColumns.split(" ");

      if (columnIndex < columnWidths.length) {
        const widthValue = columnWidths[columnIndex];
        const match = widthValue.match(/([0-9.]+)px/);
        if (match) {
          return parseFloat(match[1]);
        }
      }
    }

    // Ultimate fallback
    return 100;
  }

  private getCurrentRowHeight(table: HTMLElement, rowIndex: number): number {
    // Force layout to ensure we get current measurements
    table.offsetHeight;

    // Try to get the height from a cell in the target row
    const tableInfo = getTableInfo(table);

    if (tableInfo.rowCount > rowIndex && tableInfo.columnCount > 0) {
      try {
        const cells = getTableCells(table);
        // Get the first cell in the target row
        const targetCellIndex = rowIndex * tableInfo.columnCount;

        if (targetCellIndex < cells.length) {
          const cellElement = cells[targetCellIndex];
          const rect = cellElement.getBoundingClientRect();
          return rect.height;
        }
      } catch (error) {
        console.warn("Could not get cell height, falling back to computed style");
      }
    }

    // Fallback: get height from computed table template
    const computedStyle = window.getComputedStyle(table);
    const gridTemplateRows = computedStyle.gridTemplateRows;

    if (gridTemplateRows && gridTemplateRows !== "none") {
      const rowHeights = gridTemplateRows.split(" ");

      if (rowIndex < rowHeights.length) {
        const heightValue = rowHeights[rowIndex];
        const match = heightValue.match(/([0-9.]+)px/);
        if (match) {
          return parseFloat(match[1]);
        }
      }
    }

    // Ultimate fallback
    return 30;
  }
}

// Export a singleton instance
export const dragToResize = new DragToResize();

// Measuring a row or column as it is drawn, and writing a fixed size for it.
// Shared by the drag that resizes a track and the menus' "Fixed" button, so
// that both turn a track fixed at the size it already has.
import { getTableCells, getRowAndColumn } from "./structure";
import { fixedSizeInPixels, PX_PER_MM } from "./table-renderer";
import { getColumnWidths, getRowHeights, getSpan } from "./table-model";

export type TrackType = "row" | "column";

/**
 * How many screen pixels one of the table's CSS pixels covers. A host may zoom
 * the page with a CSS transform (Bloom does), which scales every rect and every
 * pointer movement but not the sizes the table stores. 1 where the table has no
 * layout to measure.
 */
export function screenScale(table: HTMLElement): number {
  const cssWidth = table.offsetWidth;
  return cssWidth > 0 ? table.getBoundingClientRect().width / cssWidth : 1;
}

/** The stored sizes of a table's columns or rows. */
export function trackSizes(table: HTMLElement, type: TrackType): string[] {
  return type === "column" ? getColumnWidths(table) : getRowHeights(table);
}

/**
 * The size, in CSS px, a track is drawn at. The grid's computed template gives
 * every track's used size, unscaled; where it doesn't (a test DOM with no
 * layout), a cell lying in that track alone, then the stored size.
 */
export function measureTrack(
  table: HTMLElement,
  type: TrackType,
  index: number,
  scale: number = screenScale(table),
): number {
  const sizes = trackSizes(table, type);
  const style = getComputedStyle(table);
  const used = (type === "column" ? style.gridTemplateColumns : style.gridTemplateRows)
    .trim()
    .split(/\s+/);
  if (used.length === sizes.length && used.every((token) => /^\d+(\.\d+)?px$/.test(token))) {
    return parseFloat(used[index]);
  }
  for (const cell of getTableCells(table)) {
    if (cell.classList.contains("bloom-skip")) continue;
    const span = getSpan(cell);
    if ((type === "column" ? span.x : span.y) !== 1) continue;
    const { row, column } = getRowAndColumn(table, cell);
    if ((type === "column" ? column : row) !== index) continue;
    const rect = cell.getBoundingClientRect();
    const size = (type === "column" ? rect.width : rect.height) / scale;
    if (size > 0) return size;
  }
  return fixedSizeInPixels(sizes[index]) ?? (type === "column" ? 100 : 30);
}

/**
 * The stored form of a fixed size: columns in px, rows in mm, to `mmDecimals`
 * decimal places (one, unless the sizes have to add up exactly).
 */
export function fixedSizeToken(type: TrackType, px: number, mmDecimals = 1): string {
  return type === "column" ? `${px}px` : `${(px / PX_PER_MM).toFixed(mmDecimals)}mm`;
}

/** Whether a stored track size is a fixed one (px or mm), as opposed to "fill" or "hug". */
export function isFixedSize(size: string): boolean {
  return fixedSizeInPixels(size) !== null;
}

/**
 * The value a track gets when it is made fixed: the value it has if it is
 * fixed already, otherwise the size it is drawn at, so making it fixed changes
 * nothing that can be seen.
 */
export function fixedSizeFor(table: HTMLElement, type: TrackType, index: number): string {
  const current = (trackSizes(table, type)[index] || "").trim();
  if (isFixedSize(current)) return current;
  const px = measureTrack(table, type, index);
  if (type === "column") return fixedSizeToken(type, px);
  // A row is stored in mm. Rounded to the nearest tenth, a row that hugged its
  // text could come out a fraction of a pixel shorter than the text and be
  // marked as overflowing, so round up, to the hundredth.
  return `${Math.ceil((px / PX_PER_MM) * 100) / 100}mm`;
}

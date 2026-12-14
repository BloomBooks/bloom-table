export type BorderStyle = "none" | "solid" | "dashed" | "dotted" | "double";

export interface BorderSpec {
  weight: number; // pixels
  style: BorderStyle;
  color: string; // CSS color
}

export interface CornersSpec {
  radius: number; // pixels
}

export interface SpanSpec {
  x: number; // columns >=1
  y: number; // rows >=1
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Attribute values whose malformed JSON we have already complained about, so that a
// corrupted attribute does not print a warning on every render.
const warnedBadJSONAttrs = new Set<string>();

// Persisted HTML is user-editable, so a data attribute can arrive truncated or
// hand-mangled. Treat that as "attribute absent" (null) rather than throwing: the
// renderer then falls back to defaults instead of failing to render the table at all.
function parseJSONAttr<T>(el: HTMLElement, name: string): T | null {
  const s = el.getAttribute(name);
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    const key = `${name}=${s}`;
    if (!warnedBadJSONAttrs.has(key)) {
      warnedBadJSONAttrs.add(key);
      console.warn(`Invalid JSON in ${name}; ignoring it. Value: ${s}`);
    }
    return null;
  }
}

function setJSONAttr(el: HTMLElement, name: string, value: unknown | null) {
  if (value == null) {
    el.removeAttribute(name);
  } else {
    el.setAttribute(name, JSON.stringify(value));
  }
}

// Widths / Heights (lists)

// A new table, and a new column in an old one, grows to share the width of the
// page. A table the user has just made is nearly always meant to span the
// space it sits in, and a column that hugs its text leaves that space empty.
// (structure.ts re-exports these; they live here so the size-list reader below
// can use them without an import cycle.)
export const defaultColumnWidth = "fill";
export const defaultRowHeight = "hug";

/**
 * THE tokenizer for the two size-list attributes (data-column-widths /
 * data-row-heights). Every reader of those attributes goes through
 * getColumnWidths / getRowHeights, which call this — so the whole codebase
 * agrees on what a malformed attribute means.
 *
 * Positional semantics: the attribute declares one position per comma-separated
 * token, and positions are never dropped. An empty or whitespace-only token
 * (persisted HTML is user-editable, so "100px,,50px" can arrive) means "the
 * default size for that position" and is substituted, keeping the count — a
 * reader that silently dropped it would disagree with every other layer about
 * how many columns/rows the table has, misplacing every cell after it.
 * An entirely empty (or absent) attribute declares zero positions.
 */
export function parseSizeList(raw: string | null, defaultSize: string): string[] {
  const v = (raw || "").trim();
  if (v === "") return [];
  return v.split(",").map((token) => token.trim() || defaultSize);
}

export function getColumnWidths(table: HTMLElement): string[] {
  assert(table.classList.contains("bloom-table"), "getColumnWidths: not a table");
  return parseSizeList(table.getAttribute("data-column-widths"), defaultColumnWidth);
}

export function setColumnWidths(table: HTMLElement, widths: string[]): void {
  assert(table.classList.contains("bloom-table"), "setColumnWidths: not a table");
  table.setAttribute("data-column-widths", widths.join(","));
}

export function getRowHeights(table: HTMLElement): string[] {
  assert(table.classList.contains("bloom-table"), "getRowHeights: not a table");
  return parseSizeList(table.getAttribute("data-row-heights"), defaultRowHeight);
}

export function setRowHeights(table: HTMLElement, heights: string[]): void {
  assert(table.classList.contains("bloom-table"), "setRowHeights: not a table");
  table.setAttribute("data-row-heights", heights.join(","));
}

// Spans
export function getSpan(cell: HTMLElement): SpanSpec {
  assert(cell.classList.contains("bloom-cell"), "getSpan: not a cell");
  const x = parseInt(cell.getAttribute("data-span-x") || "1", 10) || 1;
  const y = parseInt(cell.getAttribute("data-span-y") || "1", 10) || 1;
  return { x: Math.max(1, x), y: Math.max(1, y) };
}

export function setSpan(cell: HTMLElement, span: SpanSpec): void {
  assert(cell.classList.contains("bloom-cell"), "setSpan: not a cell");
  assert(span.x >= 1 && span.y >= 1, "setSpan: span must be >=1");
  cell.setAttribute("data-span-x", String(span.x));
  cell.setAttribute("data-span-y", String(span.y));
}

// Borders
// Deprecated per-cell/table border side APIs have been removed in favor of unified edge arrays.

// Edge-based model
export interface HVHorizontalEdgeCellSides {
  north?: BorderSpec | null;
  south?: BorderSpec | null;
}
export interface HVVerticalEdgeCellSides {
  west?: BorderSpec | null;
  east?: BorderSpec | null;
}
// A single interior edge can be represented either as sided entries (west/east or north/south)
// or as a single BorderSpec applied to the edge. This enables simpler authoring when there is no gap.
export type VEdgeEntry = HVVerticalEdgeCellSides | BorderSpec | null;
export type HEdgeEntry = HVHorizontalEdgeCellSides | BorderSpec | null;

// Defaults and gaps
export type EdgeDefaultSpec = BorderSpec | null; // data-border-default

export function getGapX(table: HTMLElement): string[] {
  assert(table.classList.contains("bloom-table"), "getGapX: not a table");
  const v = (table.getAttribute("data-gap-x") || "").trim();
  if (!v) return [];
  return v.split(",").map((s) => s.trim());
}
export function setGapX(table: HTMLElement, gaps: string[] | string): void {
  assert(table.classList.contains("bloom-table"), "setGapX: not a table");
  const v = Array.isArray(gaps) ? gaps.join(",") : gaps;
  table.setAttribute("data-gap-x", v);
}
export function getGapY(table: HTMLElement): string[] {
  assert(table.classList.contains("bloom-table"), "getGapY: not a table");
  const v = (table.getAttribute("data-gap-y") || "").trim();
  if (!v) return [];
  return v.split(",").map((s) => s.trim());
}
export function setGapY(table: HTMLElement, gaps: string[] | string): void {
  assert(table.classList.contains("bloom-table"), "setGapY: not a table");
  const v = Array.isArray(gaps) ? gaps.join(",") : gaps;
  table.setAttribute("data-gap-y", v);
}

/**
 * How wide a Shrink ("hug") column may grow when the table also has an Expand
 * ("fill") column. This is an experiment (BL-17485), kept in data-shrink-limit,
 * so a tester can compare the choices on real tables:
 * - "content": as wide as its text on one line, which can leave the Expand
 *   column only its floor. This is what a table without the attribute does.
 * - "even-share": no wider than an even share of the space the Expand and Shrink
 *   columns divide; past that its text wraps.
 * - "half-share": no wider than half of what each Expand column then gets.
 * - "longest-word": as narrow as its longest word.
 */
export const kShrinkLimits = ["content", "even-share", "half-share", "longest-word"] as const;
export type ShrinkLimit = (typeof kShrinkLimits)[number];

/** The table's ShrinkLimit; "content" when the attribute is absent or holds anything else. */
export function getShrinkLimit(table: HTMLElement): ShrinkLimit {
  assert(table.classList.contains("bloom-table"), "getShrinkLimit: not a table");
  const v = (table.getAttribute("data-shrink-limit") || "").trim();
  return (kShrinkLimits as readonly string[]).includes(v) ? (v as ShrinkLimit) : "content";
}

/** Set the table's ShrinkLimit. "content" removes the attribute, since it is what a table without one does. */
export function setShrinkLimit(table: HTMLElement, limit: ShrinkLimit): void {
  assert(table.classList.contains("bloom-table"), "setShrinkLimit: not a table");
  if (limit === "content") table.removeAttribute("data-shrink-limit");
  else table.setAttribute("data-shrink-limit", limit);
}

export function getEdgesH(table: HTMLElement): HEdgeEntry[][] | null {
  assert(table.classList.contains("bloom-table"), "getEdgesH: not a table");
  return parseJSONAttr<HEdgeEntry[][]>(table, "data-edges-h");
}
export function setEdgesH(table: HTMLElement, edges: HEdgeEntry[][] | null): void {
  assert(table.classList.contains("bloom-table"), "setEdgesH: not a table");
  setJSONAttr(table, "data-edges-h", edges);
}

export function getEdgesV(table: HTMLElement): VEdgeEntry[][] | null {
  assert(table.classList.contains("bloom-table"), "getEdgesV: not a table");
  return parseJSONAttr<VEdgeEntry[][]>(table, "data-edges-v");
}
export function setEdgesV(table: HTMLElement, edges: VEdgeEntry[][] | null): void {
  assert(table.classList.contains("bloom-table"), "setEdgesV: not a table");
  setJSONAttr(table, "data-edges-v", edges);
}

export function getEdgeDefault(table: HTMLElement): EdgeDefaultSpec {
  assert(table.classList.contains("bloom-table"), "getEdgeDefault: not a table");
  return parseJSONAttr<BorderSpec>(table, "data-border-default");
}
export function setEdgeDefault(table: HTMLElement, border: EdgeDefaultSpec): void {
  assert(table.classList.contains("bloom-table"), "setEdgeDefault: not a table");
  setJSONAttr(table, "data-border-default", border);
}

// (Deprecated table/cell border APIs removed; use unified edge model via get/setEdgesH/V and get/setEdgeDefault.)

// Horizontal text alignment within a cell. Default (no attribute) is center, matching the
// structural CSS. "start"/"end" are writing-direction aware (left/right in LTR).
export type CellAlign = "start" | "center" | "end";

export function getCellAlign(cell: HTMLElement): CellAlign | null {
  assert(cell.classList.contains("bloom-cell"), "getCellAlign: not a cell");
  const v = cell.getAttribute("data-align");
  return v === "start" || v === "center" || v === "end" ? v : null;
}

export function setCellAlign(cell: HTMLElement, align: CellAlign | null): void {
  assert(cell.classList.contains("bloom-cell"), "setCellAlign: not a cell");
  if (!align) cell.removeAttribute("data-align");
  else cell.setAttribute("data-align", align);
}

// Vertical text alignment within a cell. Default (no attribute) is center, matching the
// structural CSS. The vertical axis does not flip with writing direction, so these name the
// edges directly rather than start/end.
export type CellVAlign = "top" | "center" | "bottom";

export function getCellVAlign(cell: HTMLElement): CellVAlign | null {
  assert(cell.classList.contains("bloom-cell"), "getCellVAlign: not a cell");
  const v = cell.getAttribute("data-valign");
  return v === "top" || v === "center" || v === "bottom" ? v : null;
}

export function setCellVAlign(cell: HTMLElement, align: CellVAlign | null): void {
  assert(cell.classList.contains("bloom-cell"), "setCellVAlign: not a cell");
  if (!align) cell.removeAttribute("data-valign");
  else cell.setAttribute("data-valign", align);
}

// Per-cell padding override (CSS padding shorthand string, e.g. "6px 16px"). Absent => the
// stylesheet default (--cell-padding). Rendered as inline padding so it wins over the default.
export function getCellPadding(cell: HTMLElement): string | null {
  assert(cell.classList.contains("bloom-cell"), "getCellPadding: not a cell");
  const v = cell.getAttribute("data-pad");
  return v && v.trim() ? v.trim() : null;
}

export function setCellPadding(cell: HTMLElement, padding: string | null): void {
  assert(cell.classList.contains("bloom-cell"), "setCellPadding: not a cell");
  if (!padding || !padding.trim()) cell.removeAttribute("data-pad");
  else cell.setAttribute("data-pad", padding.trim());
}

// Corners
export function getTableCorners(table: HTMLElement): CornersSpec | null {
  assert(table.classList.contains("bloom-table"), "getTableCorners: not a table");
  return parseJSONAttr<CornersSpec>(table, "data-corners");
}

export function setTableCorners(table: HTMLElement, corners: CornersSpec | null): void {
  assert(table.classList.contains("bloom-table"), "setTableCorners: not a table");
  setJSONAttr(table, "data-corners", corners);
}

export function getCellCorners(cell: HTMLElement): CornersSpec | null {
  assert(cell.classList.contains("bloom-cell"), "getCellCorners: not a cell");
  return parseJSONAttr<CornersSpec>(cell, "data-corners");
}

export function setCellCorners(cell: HTMLElement, corners: CornersSpec | null): void {
  assert(cell.classList.contains("bloom-cell"), "setCellCorners: not a cell");
  setJSONAttr(cell, "data-corners", corners);
}

// Background color (any CSS color string, e.g. "#ffcc00" or "transparent").
// Stored in data-bg; the renderer applies it as the cell's --this-bg (which the
// stylesheet uses for the cell background). Absent => stylesheet default (white).
export function getCellBackground(cell: HTMLElement): string | null {
  assert(cell.classList.contains("bloom-cell"), "getCellBackground: not a cell");
  const v = cell.getAttribute("data-bg");
  return v && v.trim() ? v.trim() : null;
}

export function setCellBackground(cell: HTMLElement, color: string | null): void {
  assert(cell.classList.contains("bloom-cell"), "setCellBackground: not a cell");
  if (!color || !color.trim()) cell.removeAttribute("data-bg");
  else cell.setAttribute("data-bg", color.trim());
}

// Table background color. Stored in data-bg on the table; applied as the table's
// --bg (used by the stylesheet). Absent => transparent.
export function getTableBackground(table: HTMLElement): string | null {
  assert(table.classList.contains("bloom-table"), "getTableBackground: not a table");
  const v = table.getAttribute("data-bg");
  return v && v.trim() ? v.trim() : null;
}

export function setTableBackground(table: HTMLElement, color: string | null): void {
  assert(table.classList.contains("bloom-table"), "setTableBackground: not a table");
  if (!color || !color.trim()) table.removeAttribute("data-bg");
  else table.setAttribute("data-bg", color.trim());
}

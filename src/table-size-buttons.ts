// Four edge "+" buttons shown around the visible bounds of the selected table.
// Right/Left insert columns; Top/Bottom insert rows.
//
// This module has been partially decomposed: icon constants live in
// menu-icons.ts, stateless menu element factories in menu-widgets.ts, and
// Paint Format mode in paint-format.ts (re-exported below). What remains here
// shares the menuPopup / overlayTable / cluster module state and is a
// candidate for a next extraction as one or more units: the overlay/cluster
// lifecycle (ensureEdgeOverlays, show/hide/reposition, the proximity gate),
// the menu sections and popup lifecycle (sectionBuilders, openMenu,
// makeMenuItem), the menu command handlers (menuAddRow etc.), and the
// delete/add hover previews.

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement, Fragment } from "react";
import { BloomTable } from "./BloomTable";
import { getTableInfo, getRowAndColumn, canGrowSpan } from "./structure";
import { visibleCellBounds } from "./resize-boundary-highlight";
import { buildGrid, type SpanCover } from "./grid";
import { ProximityDiv } from "./ProximityDiv";
import { kBloomBlue } from "./constants";
import { render } from "./table-renderer";
import { fixedSizeFor, isFixedSize } from "./track-measure";
import {
  contentTypeOptions,
  dispatchCellContentChanged,
  getCurrentContentTypeId,
  setupContentsOfCell,
} from "./cell-contents";
import {
  clickTargetCell,
  currentTable,
  hostCellOf,
  isNestedTable,
  ownSelectedCell,
  ownerTable,
  selectCell,
} from "./current-table";
import { tableHistoryManager } from "./history";
import { structuralChromeAllowed } from "./structural-chrome";
import {
  cellMenuOffersItem,
  cellMenuOpenedByHost,
  hostMenuSectionFor,
} from "./cell-menu-host";
import { setCellMenuItemsSource } from "./cell-menu-items-source";
import { mountCellMenuItems } from "./components/CellMenuItems";
import type {
  CellMenuChoice,
  CellMenuChoiceOption,
  CellMenuItem,
} from "./cell-menu-model";
import { tableMarkupForClipboard } from "./prepare-for-save";
import {
  getCellAlign,
  getCellVAlign,
  getSpan,
  getGapX,
  setGapX,
  getGapY,
  setGapY,
  getCellBackground,
  getCellPadding,
  getCellCorners,
  getTableBackground,
  getColumnWidths,
  getRowHeights,
  getShrinkLimit,
  setShrinkLimit,
  type CellAlign,
  type CellVAlign,
  type ShrinkLimit,
} from "./table-model";
import { representativeBorderColorHex, toHexColor } from "./color-utils";
import { getCellPerimeterValueMap, getCellPerimeterColors } from "./border-state";
import type { BorderStyle, BorderWeight } from "./components/BorderControl/logic/types";
import { normalizeEdgeChange } from "./components/BorderControl/logic/normalize";
import {
  type FormattingScope,
  type BorderEdgeSet,
  type CellSide,
  kCellSides,
  getCellsInScope,
  classifyCellSides,
  scopeHasInnerSides,
  applyContentType,
  applyAlignment,
  applyVerticalAlignment,
  applyPadding,
  applyCorners,
  applyFill,
  applyBorderColor,
  applyBorderStyle,
  applyBorderWeight,
  copyProperties,
  pasteProperties,
  hasCopiedProperties,
} from "./formatting-commands";
import {
  enterPaintFormatMode,
  exitPaintFormatMode,
  isPaintFormatModeActive,
  setPaintFormatOverlayHider,
} from "./paint-format";
import { nextSplitSpan } from "./components/spanCommands";
import {
  enterBorderBrushMode,
  exitBorderBrushMode,
  isBorderBrushModeActive,
  updateBorderBrush,
  type BorderBrush,
} from "./border-brush";
// Toolbar icons reused on the menu (imported as URLs).
import columnDeleteIcon from "./components/icons/column-delete.svg";
import cellMergeIcon from "./components/icons/cell-merge.svg";
import cellMergeDownIcon from "./components/icons/cell-merge-down.svg";
import cellSplitIcon from "./components/icons/cell-split.svg";
import alignLeftIcon from "./components/icons/align-left.svg";
import alignCenterIcon from "./components/icons/align-center.svg";
import alignRightIcon from "./components/icons/align-right.svg";
import alignTopIcon from "./components/icons/align-top.svg";
import alignMiddleIcon from "./components/icons/align-middle.svg";
import alignBottomIcon from "./components/icons/align-bottom.svg";
import cellContentTableIcon from "./components/icons/cell-content-table.svg";
import menuRowIcon from "./components/icons/menu-row.svg";
import menuColumnIcon from "./components/icons/menu-column.svg";
import columnDragIcon from "./components/icons/column-drag.svg";
import columnGrowIcon from "./components/icons/column-grow.svg";
import columnHugIcon from "./components/icons/column-hug.svg";
import rowDragIcon from "./components/icons/row-drag.svg";
import rowGrowIcon from "./components/icons/row-grow.svg";
import rowHugIcon from "./components/icons/row-hug.svg";

// Inline SVG icons (see menu-icons.ts) so the core attach path stays free of
// React / MUI.
import {
  kAddIconSvg,
  kAddRowAboveIconSvg,
  kAddRowBelowIconSvg,
  kAddColumnLeftIconSvg,
  kAddColumnRightIconSvg,
  kMoveUpIconSvg,
  kMoveDownIconSvg,
  kMoveLeftIconSvg,
  kMoveRightIconSvg,
  kScopeAllIconSvg,
  kScopeOuterIconSvg,
  kScopeInnerIconSvg,
  kScopeBrushIconSvg,
  kBorderBrushCursorUrl,
  kCopyIconSvg,
  kPasteIconSvg,
  kCutIconSvg,
  kTrashIconSvg,
  kPaintIconSvg,
} from "./menu-icons";
// Stateless element factories for the menus (see menu-widgets.ts).
import {
  kIconSlotPx,
  kItemIconColor,
  makeGlyphPill,
  setButtonLabel,
  makeMenuHeader,
  makeDivider,
  setIconSlot,
  makeInfoNote,
  makeControlRow,
  setToggleActive,
  makeIconToggle,
  makeTextToggle,
  makeBorderStyleToggle,
  makeBorderWeightToggle,
  makeCornerToggle,
  firstPx,
  makeSliderRow,
  makeColorRow,
  setColorInputValue,
  makeCaption,
  makeScopeTabs,
  makeScopePanel,
  makeScopeGroup,
} from "./menu-widgets";
import {
  contentTypeStringId,
  onTranslationsArrived,
  translationsAreReady,
  shownLabel,
  tableUiStrings,
  uiString,
  type TableUiStringId,
} from "./ui-strings";
import { kMenuZIndex, kOverlayHighlightZIndex, kOverlayZIndex } from "./overlay-z-index";

let installed = false;
// Unique ID source for anchor names, plus the set of names minted this
// session (names found in loaded HTML but absent here are stale and must not
// be reused — see getElementAnchorName).
let anchorCounter = 0;
const mintedAnchorNames = new Set<string>();

// Reset function for testing
export function resetTableSizeButtons(): void {
  exitPaintFormatMode();
  exitBorderBrushMode();
  borderScopeMode = "all";
  removeTableSizeButtonListeners();
  installed = false;
  overlayTable = null;
  // Fresh "session" for anchor names, so tests exercise the same collision
  // rules a real page reload does.
  anchorCounter = 0;
  mintedAnchorNames.clear();

  // Reset cluster elements. Each ProximityDiv must be destroy()ed: that is the
  // only path that drops it from the module-global instance list the document
  // mousemove handler walks, and the only one that removes its wrapper (and the
  // buttons inside it) from the DOM.
  for (const prox of [proxColCluster, proxRowCluster, proxColAdd, proxRowAdd, proxTablePillTL]) {
    prox?.destroy();
  }
  colAddBtn = null;
  rowAddBtn = null;
  colMenuPill = null;
  rowMenuPill = null;
  colCluster = null;
  rowCluster = null;
  proxColCluster = null;
  proxRowCluster = null;
  proxColAdd = null;
  proxRowAdd = null;
  tablePillTL = null;
  proxTablePillTL = null;
  scrollRoomMarker?.remove();
  scrollRoomMarker = null;
  closeMenuPopup();

  // The hover previews are cached DOM nodes; keeping them across a reset means
  // a host that replaced the body content gets a detached div forever after.
  deletePreviewDiv?.remove();
  deletePreviewDiv = null;
  deletePreviewVisible = false;
  currentPreviewKind = null;
  addPreviewDiv?.remove();
  addPreviewDiv = null;
  addPreviewVisible = false;
  currentAddKind = null;
  currentAddPosition = null;
  pillTargetPreviewDiv?.remove();
  pillTargetPreviewDiv = null;
  pillTargetPreviewVisible = false;
  currentPillTargetKind = null;

  if (repositionRaf) {
    cancelAnimationFrame(repositionRaf);
    repositionRaf = 0;
  }
  // A frame already queued by the proximity gate would run updateProximityGate
  // after the reset and rebuild the overlay DOM this function just cleared.
  if (gateRaf) {
    cancelAnimationFrame(gateRaf);
    gateRaf = 0;
  }
}

// Named (not inline) so resetTableSizeButtons can remove them again. Anonymous
// closures here would stack a fresh copy on every reset + re-attach cycle.
function onFocusInForOverlays(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  const cell = target.closest(".bloom-cell") as HTMLElement | null;
  if (!cell) {
    scheduleOverlayReposition();
    return;
  }
  // The table that OWNS the focused cell is the current table, and the chrome
  // serves it alone.
  const table = ownerTable(cell);
  if (!table) return;
  showEdgeOverlays(table);
}

/**
 * Open the Cell menu for `cell` at the given viewport point. This is the one
 * Cell menu: a right-click uses it, and so does a host that puts the menu on a
 * button of its own. It returns false, and opens nothing, while Paint Format
 * mode runs, because a menu on top of that mode would let the user re-enter it
 * with a different pattern.
 */
export function openCellMenu(cell: HTMLElement, position: { x: number; y: number }): boolean {
  const table = ownerTable(cell);
  if (!table) return false;
  // Neither click mode opens a menu on a cell. Border Brush swallows the press
  // itself, and a new Cell menu here would close the popup holding the loaded
  // brush and reload one from the clicked cell's edges instead.
  if (isPaintFormatModeActive() || isBorderBrushModeActive()) return false;
  showEdgeOverlays(table);
  openMenu(["cell"], position, "context", cell);
  return true;
}

// Right-click on a cell opens the Cell menu. Like a left click, it acts at the
// current table's level: a right-click inside a nested table the user has not
// entered targets the HOST cell, not a nested one.
function onContextMenuForOverlays(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  const cell = clickTargetCell(target);
  if (!cell) return; // not on a table cell — leave the native menu alone
  const table = ownerTable(cell);
  if (!table) return;
  event.preventDefault();
  const position = {
    x: (event as MouseEvent).clientX,
    y: (event as MouseEvent).clientY,
  };
  // The host gets first refusal: it may need this cell's menu to carry items of
  // its own. See setCellMenuOpenHandler in cell-menu-host.ts.
  if (cellMenuOpenedByHost(cell, table, position)) return;
  openCellMenu(cell, position);
}

// Scroll must be capture-phase: scroll events do not bubble, so a non-capture
// window listener never hears an inner scroll container move, and the pills and
// previews (placed in fixed/document coordinates) strand at their old spots.
const kScrollListenerOptions = { capture: true, passive: true } as const;

function removeTableSizeButtonListeners(): void {
  document.removeEventListener("focusin", onFocusInForOverlays, true);
  document.removeEventListener("contextmenu", onContextMenuForOverlays, true);
  window.removeEventListener("resize", scheduleOverlayReposition);
  window.removeEventListener("scroll", scheduleOverlayReposition, kScrollListenerOptions);
  document.removeEventListener("tableHistoryUpdated", scheduleOverlayReposition as EventListener);
  // Removal matches on the capture flag only, so the passive option that the
  // install side passes is irrelevant here.
  document.removeEventListener("mousemove", onMouseMoveForProximityGate as EventListener);
  gateInstalled = false;
}

export function ensureTableSizeButtons(): void {
  if (installed) return;
  installed = true;

  ensureEdgeOverlays();

  document.addEventListener("focusin", onFocusInForOverlays, true);
  document.addEventListener("contextmenu", onContextMenuForOverlays, true);

  window.addEventListener("resize", scheduleOverlayReposition, {
    passive: true,
  });
  window.addEventListener("scroll", scheduleOverlayReposition, kScrollListenerOptions);
  document.addEventListener("tableHistoryUpdated", scheduleOverlayReposition as EventListener);

  installProximityGate();
}

// --- Contextual control clusters ---
// Each cluster pairs an "add" ("+") button with the "..." menu pill and tracks
// the current selection: the column cluster sits above the current column (a
// vertical stack — same horizontal position); the row cluster sits to the left
// of the current row (a horizontal pair — same vertical position).
let colAddBtn: HTMLButtonElement | null = null; // add column (to the right of current)
let rowAddBtn: HTMLButtonElement | null = null; // add row (below current)
let colMenuPill: HTMLButtonElement | null = null;
let rowMenuPill: HTMLButtonElement | null = null;

// Cluster containers + their proximity wrappers
let colCluster: HTMLDivElement | null = null;
let rowCluster: HTMLDivElement | null = null;
let proxColCluster: ProximityDiv | null = null;
let proxRowCluster: ProximityDiv | null = null;

// The "+" add buttons are table-level (not tied to the selected row/column):
// the row "+" sits below the table, the column "+" to its right.
let proxColAdd: ProximityDiv | null = null;
let proxRowAdd: ProximityDiv | null = null;

// Table-level menu pill (table icon + "..."), horizontally centered above the
// table's top edge. Opens the "Table" menu.
let tablePillTL: HTMLButtonElement | null = null;
let proxTablePillTL: ProximityDiv | null = null;

// The open popup menu; null when closed. menuOpenId identifies which trigger
// opened it (so clicking the same pill toggles it closed). menuTargetCell is the
// cell the menu acts on (the right-clicked cell, or the selected cell for pills).
let menuPopup: HTMLDivElement | null = null;
let menuOpenId: string | null = null;
let menuTargetCell: HTMLElement | null = null;
// Set while a popup shows the Cell section, whose items are a mounted React
// component; closing the popup takes the component down with it.
let unmountCellSection: (() => void) | null = null;
// The open Row, Column or Table menu's host section: what draws it again, after a
// content-type change, and what tears it down when the menu closes.
let hostSectionInMenu: { redraw: () => void; tearDown: () => void } | null = null;
// Keeps the open menu inside the window when its height changes.
let menuResizeObserver: ResizeObserver | null = null;

let overlayTable: HTMLElement | null = null;
let repositionRaf = 0;

// --- Hover preview overlay for delete actions ---
let deletePreviewDiv: HTMLDivElement | null = null;
let deletePreviewVisible = false;
type PreviewKind = "row" | "column";
let currentPreviewKind: PreviewKind | null = null;

// Shared dimensions
const kAddButtonLength = 50; // px, long side of add button (tall for columns, wide for rows)
const kAddPreviewThickness = 10; // px, thickness of the pulsing add preview bar

// Ensure global overlay styles exist (for animations)
let overlayStylesInstalled = false;
function ensureOverlayStyles() {
  if (overlayStylesInstalled) return;
  const style = document.createElement("style");
  style.textContent = `
/* Enable referencing anchors anywhere in the document */
html { anchor-scope: all; }
@keyframes btable-pulse {
  0% { opacity: 0.25; }
  50% { opacity: 0.9; }
  100% { opacity: 0.25; }
}`;
  document.head.appendChild(style);
  overlayStylesInstalled = true;
}

// The edge of the table a "+" button appends at. Only the right (a column) and
// the bottom (a row) have a button.
type OverlaySide = "right" | "bottom";

// The accessible names of the on-canvas "+" buttons. They must differ from
// every other button in the document that inserts a row or a column: the React
// sidebar's buttons ("Insert Column Right" and the rest) and the pill menu's
// items ("Add Column Right" and the rest). Each name says which edge of the
// table the button appends at, which is also what the button does.
const kAddOverlayLabelId: Record<OverlaySide, TableUiStringId> = {
  right: "AddButton.ColumnAtRightEdge",
  bottom: "AddButton.RowAtBottomEdge",
};

// Label a button with one of the library's strings, as its tooltip and its
// accessible name. The id stays on the button, so relabelChrome can label it
// again in a new language.
function labelButton(btn: HTMLButtonElement, id: TableUiStringId): void {
  btn.dataset.labelId = id;
  setButtonLabel(btn, uiString(id));
}

function makeOverlay(
  onClick: () => void,
  iconSvg: string,
  side: OverlaySide,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  labelButton(btn, kAddOverlayLabelId[side]);
  // Edit-time chrome living outside the table; prepare-for-save strips it.
  btn.setAttribute("data-table-overlay", "add-button");
  Object.assign(btn.style, {
    position: "absolute",
    // base size; will be overridden per kind/side below
    width: "24px",
    height: "24px",
    borderRadius: "12px",
    border: "1px solid rgba(0,0,0,0.3)",
    backgroundColor: "#2D8294",
    color: "#fff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
    zIndex: kOverlayZIndex,
    cursor: "pointer",
    display: "none",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
  } as CSSStyleDeclaration);

  // Add buttons are bigger targets: a pill along the edge they insert on.
  if (side === "right") {
    // Tall rounded rectangle for columns
    btn.style.width = "24px";
    btn.style.height = `${kAddButtonLength}px`;
    btn.style.borderRadius = "12px"; // pill-like vertically
  } else {
    // Wide rounded rectangle for rows
    btn.style.width = `${kAddButtonLength}px`;
    btn.style.height = "24px";
    btn.style.borderRadius = "12px"; // pill-like horizontally
  }
  // Inject the icon as inline SVG for crisp rendering
  btn.innerHTML = iconSvg;
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", () => onClick());
  return btn;
}

// Build a cluster container (a flex box) wrapped by anchor positioning. The
// column cluster lays out horizontally ("+" then "..." to its right, above the
// column); the row cluster stacks vertically ("+" then "..." below it, left of
// the row).
function makeClusterContainer(kind: MenuKind): HTMLDivElement {
  const div = document.createElement("div");
  div.setAttribute("data-overlay-cluster", kind);
  // Also tagged for prepare-for-save: the cluster is appended to <body> here and
  // later moved into a ProximityDiv wrapper, so it must be strippable either way.
  div.setAttribute("data-table-overlay", "cluster");
  Object.assign(div.style, {
    position: "static",
    zIndex: kOverlayZIndex,
    display: "none",
    gap: "6px",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
  } as any);
  div.style.flexDirection = kind === "column" ? "row" : "column";
  document.body.appendChild(div);
  return div;
}

function ensureEdgeOverlays() {
  ensureOverlayStyles();
  // One "+" per axis; reshaped to a small pill so it pairs neatly with the menu.
  if (!colAddBtn) colAddBtn = makeOverlay(tryInsertColumnRight, kAddIconSvg, "right");
  if (!rowAddBtn) rowAddBtn = makeOverlay(tryInsertRowBelow, kAddIconSvg, "bottom");
  for (const b of [colAddBtn, rowAddBtn]) {
    if (!b) continue;
    b.style.width = "";
    b.style.minWidth = "30px";
    b.style.height = "20px";
    b.style.borderRadius = "10px";
    b.style.padding = "0 8px";
  }
  // The "..." menu pills (row/column) and the table-level pills.
  ensureMenuPills();
  ensureTablePills();

  // Assemble each cluster as [ + ][ ... ] (add button nearest the table edge).
  // Double the resting opacity of the row/column menu affordances (ProximityDiv
  // defaults to 0.08) so the "..." pills are easier to spot at rest.
  if (!colCluster) {
    colCluster = makeClusterContainer("column");
    proxColCluster = new ProximityDiv(document.body, colCluster, { minOpacity: 0.16 });
  }
  if (!rowCluster) {
    rowCluster = makeClusterContainer("row");
    proxRowCluster = new ProximityDiv(document.body, rowCluster, { minOpacity: 0.16 });
  }
  const addToCluster = (cluster: HTMLDivElement, ...els: (HTMLElement | null)[]) => {
    for (const el of els) {
      if (!el) continue;
      el.style.position = "static";
      el.style.display = "flex";
      if (!cluster.contains(el)) cluster.appendChild(el);
    }
  };
  // The clusters now hold only the "..." menu pill (anchored to the selected
  // row/column). The "+" buttons are positioned table-relative below.
  addToCluster(colCluster, colMenuPill);
  addToCluster(rowCluster, rowMenuPill);

  // Each "+" gets its own proximity wrapper so it can be placed at a table edge,
  // independent of the selection-anchored clusters.
  if (colAddBtn) {
    colAddBtn.style.position = "static";
    if (!proxColAdd) proxColAdd = new ProximityDiv(document.body, colAddBtn);
  }
  if (rowAddBtn) {
    rowAddBtn.style.position = "static";
    if (!proxRowAdd) proxRowAdd = new ProximityDiv(document.body, rowAddBtn);
  }

  // Hover previews: the "+" shows where the new line will land.
  const ensureAddHover = (
    btn: HTMLButtonElement | null,
    kind: PreviewKind,
    position: "above" | "below" | "left" | "right",
  ) => {
    if (!btn) return;
    if ((btn as any)._hasAddPreviewHandlers) return;
    (btn as any)._hasAddPreviewHandlers = true;
    btn.addEventListener("mouseenter", () => showAddPreview(kind, position));
    btn.addEventListener("mouseleave", hideAddPreview);
  };
  ensureAddHover(colAddBtn, "column", "right");
  ensureAddHover(rowAddBtn, "row", "below");
}

function ensureMenuPills(): void {
  if (!colMenuPill) {
    colMenuPill = makeGlyphPill(menuColumnIcon, "display:block;height:16px;width:auto");
    labelButton(colMenuPill, "Pill.ColumnMenu");
    colMenuPill.setAttribute("data-btable-menu-pill", "column");
    attachPillTargetPreview(colMenuPill, "column");
    colMenuPill.addEventListener("click", (e) => {
      e.stopPropagation();
      hidePillTargetPreview();
      togglePillMenu("column", colMenuPill!, "pill:column");
    });
  }
  if (!rowMenuPill) {
    rowMenuPill = makeGlyphPill(menuRowIcon, "display:block;width:16px;height:auto");
    labelButton(rowMenuPill, "Pill.RowMenu");
    rowMenuPill.setAttribute("data-btable-menu-pill", "row");
    attachPillTargetPreview(rowMenuPill, "row");
    rowMenuPill.addEventListener("click", (e) => {
      e.stopPropagation();
      hidePillTargetPreview();
      togglePillMenu("row", rowMenuPill!, "pill:row");
    });
  }
}

function ensureTablePills(): void {
  const make = (id: string) => {
    const pill = makeGlyphPill(cellContentTableIcon, "display:block;width:16px;height:16px");
    labelButton(pill, "Pill.TableMenu");
    pill.setAttribute("data-btable-menu-pill", "table");
    attachPillTargetPreview(pill, "table");
    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      hidePillTargetPreview();
      togglePillMenu("table", pill, id);
    });
    return pill;
  };
  // The table pill is the menu entry point and lives above the table, away from
  // where the cursor usually is — keep it clearly visible at rest (rather than
  // fading to near-invisible) so it's discoverable.
  if (!tablePillTL) {
    tablePillTL = make("pill:table:tl");
    proxTablePillTL = new ProximityDiv(document.body, tablePillTL, { minOpacity: 0.6 });
  }
}

function relabelChrome(): void {
  for (const btn of [colAddBtn, rowAddBtn, colMenuPill, rowMenuPill, tablePillTL]) {
    if (btn) labelButton(btn, btn.dataset.labelId as TableUiStringId);
  }
}
// The pills and "+" buttons are built once and kept, and a host's translations
// usually arrive after the first table is attached, so the chrome is built in
// English and held back until they come. Then it is relabelled where it stands,
// and shown if the pointer is already on a table.
onTranslationsArrived(() => {
  relabelChrome();
  refreshStructuralChrome();
});

// ===== "..." pill menus =====
// A menu is composed of one or more of these sections. Pills open a single
// section (row/column/table); right-clicking a cell opens the Cell section.
type SectionName = "cell" | "row" | "column" | "table";
// Pills are triggered for the row/column/table sections only.
type MenuKind = "row" | "column" | "table";

// Context the section builders compute against (the cell the menu acts on).
type MenuCtx = {
  table: HTMLElement | null;
  cell: HTMLElement | null;
  row: number;
  col: number;
  rowCount: number;
  colCount: number;
};

function makeMenuItem(
  label: string,
  fn: () => void,
  previewKind?: PreviewKind,
  disabled = false,
  icon?: string,
): HTMLButtonElement {
  const item = document.createElement("button");
  item.type = "button";
  item.setAttribute("aria-label", label);
  item.setAttribute("role", "menuitem");
  item.disabled = disabled;
  if (disabled) item.setAttribute("aria-disabled", "true");
  Object.assign(item.style, {
    display: "flex",
    alignItems: "center",
    width: "100%",
    textAlign: "left",
    padding: "6px 14px",
    background: "transparent",
    border: "none",
    color: disabled ? "#bbb" : "#222",
    fontSize: "13px",
    cursor: disabled ? "default" : "pointer",
    boxSizing: "border-box",
  } as CSSStyleDeclaration);

  const slot = document.createElement("span");
  Object.assign(slot.style, {
    flex: `0 0 ${kIconSlotPx}px`,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    opacity: disabled ? "0.4" : "1",
  } as CSSStyleDeclaration);
  setIconSlot(slot, icon, kItemIconColor);
  const text = document.createElement("span");
  text.textContent = label;
  text.style.flex = "1 1 auto";
  item.appendChild(slot);
  item.appendChild(text);

  item.addEventListener("mousedown", (e) => e.preventDefault());
  if (!disabled) {
    item.addEventListener("mouseenter", () => {
      item.style.background = "#eef6f8";
      if (previewKind) showDeletePreview(previewKind);
    });
    item.addEventListener("mouseleave", () => {
      item.style.background = "transparent";
      if (previewKind) hideDeletePreview();
    });
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      if (previewKind) hideDeletePreview();
      // Every command must act on the cell the menu was opened for. Closing the
      // popup clears menuTargetCell, and getMenuCell would then fall back to
      // whatever cell carries .cell--selected — a different cell, because a
      // right-click on a cell with no editable child never selects it. So hold
      // the target across the call.
      const target = menuTargetCell;
      closeMenuPopup();
      menuTargetCell = target;
      try {
        fn();
      } finally {
        menuTargetCell = null;
      }
    });
  }
  return item;
}

// "Size" control for the selected row or column: a 3-way choice — Expand (fill),
// Shrink (hug the content), or Drag to size (a fixed measurement) — mirroring the sidebar's
// Size control. `dim` selects whether it drives column widths or row heights.
function buildSizeControl(ctx: MenuCtx, dim: "column" | "row"): HTMLElement {
  const table = ctx.table;
  const growIcon = dim === "column" ? columnGrowIcon : rowGrowIcon;
  const hugIcon = dim === "column" ? columnHugIcon : rowHugIcon;
  const dragIcon = dim === "column" ? columnDragIcon : rowDragIcon;
  const index = dim === "column" ? ctx.col : ctx.row;

  const read = (): string => {
    if (!table) return "hug";
    try {
      const c = new BloomTable(table);
      const raw = (dim === "column" ? c.getColumnWidth(index) : c.getRowHeight(index)) || "hug";
      return typeof raw === "string" ? raw.trim() : raw;
    } catch {
      return "hug";
    }
  };
  const write = (value: string) => {
    if (!table) return;
    try {
      const c = new BloomTable(table);
      if (dim === "column") c.setColumnWidth(index, value);
      else c.setRowHeight(index, value);
      render(table);
    } catch {}
  };

  const grow = makeIconToggle(growIcon, uiString("Size.Expand"), false, () => {
    write("fill");
    refresh();
  });
  const hug = makeIconToggle(hugIcon, uiString("Size.Shrink"), false, () => {
    write("hug");
    refresh();
  });
  const fixed = makeTextToggle("", uiString("Size.DragToSize"), false, () => {
    if (!table) return;
    write(fixedSizeFor(table, dim, index));
    refresh();
  });
  // Each choice shows its name under its icon (for a fixed size, under the
  // measurement), and its tooltip says what the choice does. Returns the part
  // above the name, which holds the icon or the measurement.
  const addCaption = (btn: HTMLButtonElement, name: string, explanation: string): HTMLSpanElement => {
    btn.title = explanation;
    const top = document.createElement("span");
    Object.assign(top.style, {
      height: "20px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    } as CSSStyleDeclaration);
    while (btn.firstChild) top.appendChild(btn.firstChild);
    const caption = document.createElement("span");
    caption.textContent = name;
    Object.assign(caption.style, {
      fontSize: "11px",
      lineHeight: "13px",
      color: "#222",
      whiteSpace: "nowrap",
    } as CSSStyleDeclaration);
    btn.append(top, caption);
    Object.assign(btn.style, {
      width: "auto",
      minWidth: "48px",
      height: "auto",
      flexDirection: "column",
      padding: "2px 6px",
    } as CSSStyleDeclaration);
    return top;
  };
  addCaption(grow, uiString("Size.Expand"), uiString("Size.Expand.Tooltip"));
  addCaption(hug, uiString("Size.Shrink"), uiString("Size.Shrink.Tooltip"));
  const fixedValue = addCaption(fixed, uiString("Size.DragToSize"), uiString("Size.DragToSize.Tooltip"));

  // Fixed sizes can carry long float tails (e.g. a drag-resize writing
  // 89.99999618530273px); trim them for display only — the stored value keeps
  // full precision. px rounds to whole pixels; mm keeps one decimal (1mm is
  // ~3.8px, so whole-mm rounding would misreport meaningfully).
  const roundedLabel = (s: string): string => {
    const m = s.match(/^(-?\d+(?:\.\d+)?)(px|mm)$/i);
    if (!m) return s;
    const n = parseFloat(m[1]);
    return m[2].toLowerCase() === "px"
      ? uiString("Units.Pixels", Math.round(n))
      : uiString("Units.Millimetres", Math.round(n * 10) / 10);
  };

  // Re-derive the active option (and the fixed-size label) from the table after
  // every change, since the menu stays open and isn't rebuilt on edit.
  const refresh = () => {
    const current = read();
    const mode: "grow" | "hug" | "fixed" =
      current === "fill" ? "grow" : isFixedSize(current) ? "fixed" : "hug";
    // The measurement once the row or column has a fixed size; until then, the drag icon.
    if (mode === "fixed") fixedValue.textContent = roundedLabel(current);
    else setIconSlot(fixedValue, dragIcon, kBloomBlue);
    setToggleActive(grow, mode === "grow");
    setToggleActive(hug, mode === "hug");
    setToggleActive(fixed, mode === "fixed");
  };
  refresh();

  return makeControlRow(uiString("Size.Label"), [grow, hug, fixed]);
}

// ----- Section builders -----
function buildMenuCtx(cell: HTMLElement | null): MenuCtx {
  const table = (cell ? ownerTable(cell) : null) ?? overlayTable;
  let row = 0,
    col = 0,
    rowCount = 1,
    colCount = 1;
  if (table) {
    try {
      const info = getTableInfo(table);
      rowCount = info.rowCount;
      colCount = info.columnCount;
    } catch {}
  }
  if (cell && table) {
    try {
      const pos = getRowAndColumn(table, cell);
      row = pos.row;
      col = pos.column;
    } catch {}
  }
  return { table, cell, row, col, rowCount, colCount };
}

// Scope plumbing shared by the formatting/content-type builders: the cells a
// command targets, and the value they all agree on (undefined when mixed).
function scopeCells(ctx: MenuCtx, scope: FormattingScope) {
  const table = ctx.table;
  const cells = () => (table ? getCellsInScope(table, scope, ctx.cell) : []);
  const common = <T>(get: (c: HTMLElement) => T): T | undefined => {
    const list = cells();
    if (!list.length) return undefined;
    const first = get(list[0]);
    return list.every((c) => get(c) === first) ? first : undefined;
  };
  return { table, cells, seed: cells()[0], common };
}

// Does this menu offer the item? A host can refuse any of them for the cell the
// menu acts on; see cell-menu-host.ts. Every builder below asks before it
// makes a row, so a refused row is never built and a section left with no rows
// returns nothing, taking its divider and header with it.
function menuOffers(ctx: MenuCtx, itemId: string): boolean {
  return cellMenuOffersItem(itemId, ctx.cell, ctx.table);
}

// The Content Type chooser as data: one option per registered type the host
// allows, applied to every cell in the scope. All four menus and every host get
// their Content Type row from this, so they cannot differ about which types a
// cell offers or which one it is on.
function contentTypeChoice(ctx: MenuCtx, scope: FormattingScope): CellMenuChoice | undefined {
  const { table, cells, seed, common } = scopeCells(ctx, scope);
  if (!table || !seed) return undefined;
  if (!menuOffers(ctx, "contentType")) return undefined;
  const chosenId = common((c) => getCurrentContentTypeId(c));
  const options: CellMenuChoiceOption[] = contentTypeOptions()
    .filter((opt) => menuOffers(ctx, `contentType:${opt.id}`))
    .map((opt) => ({
      id: opt.id,
      label: opt.englishName,
      labelId: contentTypeStringId(opt.id),
      icon: opt.icon,
      // Mixed content across the scope leaves every option unchosen.
      chosen: !!chosenId && chosenId === opt.id,
      choose: () => applyContentType(table, scope, cells(), opt.id),
    }));
  if (!options.length) return undefined;
  return {
    kind: "choice",
    id: "contentType",
    group: "contentType",
    label: tableUiStrings["ContentType.Label"],
    labelId: "ContentType.Label",
    presentation: "iconToggleRow",
    options,
  };
}

// A choice row for the popup, drawn as the item's `presentation` asks: the label
// on one line and one toggle button per option below it, the chosen one pressed.
// An option with no icon gets a text toggle, so what the row shows is the model's
// own icon field. Choosing one applies it and then asks the model again which
// option the cell is on, so the toggles show the cell's state rather than a guess
// about what the command did.
function renderChoiceRow(
  ctx: MenuCtx,
  scope: FormattingScope,
  item: CellMenuChoice,
): HTMLElement {
  const buttons: HTMLButtonElement[] = [];
  const refresh = () => {
    const chosen = contentTypeChoice(ctx, scope)?.options.find((o) => o.chosen)?.id;
    buttons.forEach((b) => setToggleActive(b, !!chosen && b.dataset.ctId === chosen));
  };
  for (const opt of item.options) {
    const choose = () => {
      opt.choose();
      refresh();
      // The host's section may depend on what the cells hold now.
      hostSectionInMenu?.redraw();
    };
    const label = shownLabel(opt);
    const b = opt.icon
      ? makeIconToggle(opt.icon, label, opt.chosen, choose)
      : makeTextToggle(label, label, opt.chosen, choose);
    b.dataset.ctId = opt.id;
    buttons.push(b);
  }
  return makeControlRow(shownLabel(item), buttons);
}

// The Content Type chooser: an icon toggle per registered type, applied to
// every cell in the scope. Its own section in all four menus.
function buildContentTypeControls(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const choice = contentTypeChoice(ctx, scope);
  return choice ? [renderChoiceRow(ctx, scope, choice)] : [];
}

// The Content Type chooser as its own divider-separated section.
function buildContentTypeSection(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const controls = buildContentTypeControls(ctx, scope);
  return controls.length ? [makeDivider(), ...controls] : [];
}

// The host's own section in the Row, Column or Table menu, directly after Content
// Type, with no divider of its own; see setHostMenuSectionProvider in
// cell-menu-host.ts. The host is asked again whenever a content-type choice in
// this menu changes the cells. (The Cell menu gets its host section through the
// model instead; see cellMenuItems.)
function buildHostSection(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const { table, cells, seed } = scopeCells(ctx, scope);
  if (!table || !seed) return [];
  const container = document.createElement("div");
  container.setAttribute("data-btable-host-section", scope);
  const root = createRoot(container);
  // Each drawing gets a key of its own, so the host's controls mount afresh for
  // the cells as they now are rather than keeping state from before.
  let drawing = 0;
  // Rendered synchronously: the menu is measured as soon as it is built.
  const draw = () => {
    const section = hostMenuSectionFor(scope, cells(), table);
    drawing++;
    flushSync(() => root.render(createElement(Fragment, { key: drawing }, section)));
    container.style.display = section === undefined ? "none" : "";
  };
  draw();
  hostSectionInMenu = {
    redraw: draw,
    // Unmounting inside the event that closed the menu could land in the middle
    // of a React host's own work, so let that finish first.
    tearDown: () => setTimeout(() => root.unmount(), 0),
  };
  return [container];
}

// ===== The border scope chooser =====
// Four folder tabs — All, Outer, Inner, Border Brush — opening into a panel
// that holds the caption, Border color, Border Style and Border Weight. The
// panel is the body of the selected tab, so the choosers say which edges they
// write instead of leaving the user to guess.

type BorderScopeMode = BorderEdgeSet | "brush";

// Remembered for the session, so a user who works in one mode does not re-pick
// it at every menu. Not persisted: it is a working habit, not a document value.
let borderScopeMode: BorderScopeMode = "all";

// What each tab means for the scope whose menu this is, in words. The Inner tab
// is disabled where the scope has no interior, so its cell wording never shows;
// it shares the table's string, which says the same thing.
const kScopeCaptionIds: Record<BorderScopeMode, Record<FormattingScope, TableUiStringId>> = {
  all: {
    cell: "Border.ScopeCaption.All.Cell",
    row: "Border.ScopeCaption.All.Row",
    column: "Border.ScopeCaption.All.Column",
    table: "Border.ScopeCaption.All.Table",
  },
  outer: {
    cell: "Border.ScopeCaption.Outer.Cell",
    row: "Border.ScopeCaption.Outer.Row",
    column: "Border.ScopeCaption.Outer.Column",
    table: "Border.ScopeCaption.Outer.Table",
  },
  inner: {
    cell: "Border.ScopeCaption.Inner.Table",
    row: "Border.ScopeCaption.Inner.Row",
    column: "Border.ScopeCaption.Inner.Column",
    table: "Border.ScopeCaption.Inner.Table",
  },
  brush: {
    cell: "Border.ScopeCaption.Brush",
    row: "Border.ScopeCaption.Brush",
    column: "Border.ScopeCaption.Brush",
    table: "Border.ScopeCaption.Brush",
  },
};

function buildBorderScopeGroup(
  ctx: MenuCtx,
  scope: FormattingScope,
  table: HTMLElement,
  cells: () => HTMLElement[],
  seed: HTMLElement,
): HTMLElement | null {
  const offersColor = menuOffers(ctx, "borderColor");
  const offersStyle = menuOffers(ctx, "borderStyle");
  const offersWeight = menuOffers(ctx, "borderWeight");
  if (!offersColor && !offersStyle && !offersWeight) return null;

  // A scope with no interior cannot offer Inner. A remembered "inner" still
  // shows as "all" here without overwriting the memory, so the next menu that
  // does have an interior opens on Inner again.
  const hasInner = scopeHasInnerSides(table, cells());
  let mode: BorderScopeMode =
    borderScopeMode === "inner" && !hasInner ? "all" : borderScopeMode;

  // Which of a cell's sides belong to an edge set, built against one grid so a
  // refresh classifies the whole scope in a single pass.
  const sidesBySet = (set: BorderEdgeSet): Array<[HTMLElement, CellSide[]]> => {
    const list = cells();
    if (set === "all") return list.map((c) => [c, kCellSides] as [HTMLElement, CellSide[]]);
    const grid = buildGrid(table);
    return list.map((c) => {
      const cls = classifyCellSides(table, list, c, grid);
      return [c, kCellSides.filter((s) => cls[s] === set)] as [HTMLElement, CellSide[]];
    });
  };

  // The values every edge IN THE CURRENT SET agrees on, so the pressed toggle
  // describes the edges the next click would write and not the other half of
  // the selection. A cell contributing no side to the set is skipped. Style,
  // weight and color come out of one walk of the scope, reading each cell's
  // perimeter once; three separate walks would classify the grid and resolve
  // every perimeter three times per refresh.
  //
  // `style` and `weight` are "mixed" when the set disagrees and undefined when
  // no edge is in the set. `color` is the one color every visible edge of the
  // set carries, the scope's representative color when no edge in the set is
  // visible, or "" when they disagree, which the picker shows as no selection.
  // Picking one of several colors would claim the set has a color it does not.
  type Agreed<T> = T | "mixed" | undefined;
  const agreedInSet = (
    set: BorderEdgeSet,
  ): { style: Agreed<BorderStyle>; weight: Agreed<BorderWeight>; color: string } => {
    let style: Agreed<BorderStyle>;
    let weight: Agreed<BorderWeight>;
    let seen = false;
    let color: string | undefined;
    let colorMixed = false;
    for (const [c, sides] of sidesBySet(set)) {
      if (!sides.length) continue;
      const m = getCellPerimeterValueMap(c);
      const colors = getCellPerimeterColors(c);
      for (const s of sides) {
        if (!seen) {
          style = m[s].style;
          weight = m[s].weight;
          seen = true;
        } else {
          if (style !== m[s].style) style = "mixed";
          if (weight !== m[s].weight) weight = "mixed";
        }
        const hex = colors[s] ? toHexColor(colors[s]) : undefined;
        if (!hex) continue;
        if (color === undefined) color = hex;
        else if (color !== hex) colorMixed = true;
      }
    }
    return {
      style,
      weight,
      color: colorMixed ? "" : (color ?? representativeBorderColorHex(seed)),
    };
  };

  const readSet = (): BorderEdgeSet => (mode === "brush" ? "all" : mode);
  let colorValue = agreedInSet(readSet()).color;

  // The loaded brush, while Border Brush mode runs. Style and weight stay
  // consistent through the same rule every other edit path uses.
  let brush: BorderBrush = { style: "solid", weight: 1, color: colorValue };

  const panel = makeScopePanel();
  const caption = makeCaption(uiString(kScopeCaptionIds[mode][scope]));
  panel.appendChild(caption);

  // Loading the brush, from the tab and from a menu that opens on a remembered
  // Border Brush. Both go through here: a menu that showed the Brush tab
  // without entering the mode would promise a brush that paints nothing.
  const loadBrush = () => {
    // Whatever the toggles were already showing, so the first stroke paints
    // what the user is looking at. Where the set disagrees the brush needs a
    // definite value all the same: a stroke has to paint something, so a mixed
    // style or weight loads as a plain 1px solid line and a mixed color as the
    // scope's representative color rather than an empty string, which would be
    // stored on the edge as its color.
    const agreed = agreedInSet(readSet());
    brush = {
      style: agreed.style === undefined || agreed.style === "mixed" ? "solid" : agreed.style,
      weight: agreed.weight === undefined || agreed.weight === "mixed" ? 1 : agreed.weight,
      color: agreed.color || representativeBorderColorHex(seed),
    };
    // The group is the brush's owner: a press on its tabs or choosers reloads
    // the brush rather than ending the mode, wherever the group is mounted.
    enterBorderBrushMode(group, brush);
    panel.style.setProperty("cursor", kBorderBrushCursorUrl);
  };

  const styleButtons: HTMLButtonElement[] = [];
  const weightButtons: HTMLButtonElement[] = [];
  const refreshBorderToggles = () => {
    // Style and weight are coupled in the model (style "none" zeroes the
    // weight, weight 0 turns the style off, and either one can re-arm the
    // other), so every change refreshes BOTH rows. In brush mode the rows and
    // the picker show the loaded brush; otherwise the values the current set
    // agrees on, or none.
    const shown = mode === "brush" ? brush : agreedInSet(mode);
    styleButtons.forEach((b) =>
      setToggleActive(
        b,
        shown.style !== undefined && shown.style !== "mixed" && b.dataset.style === shown.style,
      ),
    );
    weightButtons.forEach((b) =>
      setToggleActive(
        b,
        shown.weight !== undefined &&
          shown.weight !== "mixed" &&
          Number(b.dataset.weight) === shown.weight,
      ),
    );
    colorValue = shown.color;
    if (colorRow) setColorInputValue(colorRow, "borderColor", colorValue);
  };

  // Border color sits to the right of Border Style on one line: both describe
  // the stroke, and the weight row below then reads as the group's last line.
  const colorRow = offersColor
    ? makeColorRow(
        [
          {
            id: "borderColor",
            label: uiString("Border.Color"),
            value: colorValue,
            onInput: (color) => {
              colorValue = color;
              if (mode === "brush") {
                brush = { ...brush, color };
                updateBorderBrush(brush);
                return;
              }
              applyBorderColor(table, scope, cells(), color, mode);
              refreshBorderToggles();
            },
          },
        ],
        { inset: false },
      )
    : null;

  for (const style of ["none", "solid", "dashed", "dotted", "double"] as BorderStyle[]) {
    const b = makeBorderStyleToggle(style, () => {
      if (mode === "brush") {
        const next = normalizeEdgeChange(brush, { style });
        brush = { ...brush, style: next.style, weight: next.weight as BorderWeight };
        updateBorderBrush(brush);
      } else {
        applyBorderStyle(table, scope, cells(), style, mode);
      }
      refreshBorderToggles();
    });
    styleButtons.push(b);
  }
  const styleRow = offersStyle
    ? makeControlRow(uiString("Border.Style.Label"), styleButtons, { inset: false })
    : null;
  if (styleRow || colorRow) {
    const line = document.createElement("div");
    Object.assign(line.style, {
      display: "flex",
      alignItems: "flex-start",
      gap: "16px",
    } as CSSStyleDeclaration);
    if (styleRow) line.appendChild(styleRow);
    if (colorRow) line.appendChild(colorRow);
    panel.appendChild(line);
  }

  for (const weight of [0, 1, 2, 4] as BorderWeight[]) {
    const b = makeBorderWeightToggle(weight, () => {
      if (mode === "brush") {
        const next = normalizeEdgeChange(brush, { weight });
        brush = { ...brush, style: next.style, weight: next.weight as BorderWeight };
        updateBorderBrush(brush);
      } else {
        applyBorderWeight(table, scope, cells(), weight, mode);
      }
      refreshBorderToggles();
    });
    weightButtons.push(b);
  }
  if (offersWeight)
    panel.appendChild(makeControlRow(uiString("Border.Weight.Label"), weightButtons, { inset: false }));

  const tabs = makeScopeTabs(
    [
      { id: "all", label: uiString("Border.Scope.All"), icon: kScopeAllIconSvg },
      { id: "outer", label: uiString("Border.Scope.Outer"), icon: kScopeOuterIconSvg },
      {
        id: "inner",
        label: uiString("Border.Scope.Inner"),
        icon: kScopeInnerIconSvg,
        disabled: !hasInner,
      },
      { id: "brush", label: uiString("Border.Scope.Brush"), icon: kScopeBrushIconSvg },
    ],
    mode,
    (id) => {
      const chosen = id as BorderScopeMode;
      if (chosen === "brush") {
        loadBrush();
      } else {
        exitBorderBrushMode();
        panel.style.removeProperty("cursor");
      }
      borderScopeMode = chosen;
      mode = chosen;
      caption.textContent = uiString(kScopeCaptionIds[chosen][scope]);
      // Choosing a tab changes no border; it only says which ones the next
      // choice writes.
      refreshBorderToggles();
    },
  );

  const group = makeScopeGroup(tabs.root, panel);

  // A menu opening on a remembered Border Brush enters the mode now, so the
  // selected tab and the loaded brush always say the same thing.
  if (mode === "brush") loadBrush();
  refreshBorderToggles();
  return group;
}

// The formatting controls shared by all four menus: Alignment, Padding, Fill,
// the border scope group, Corners. Each control applies to every cell in the
// given scope (the cell / its row / its column / the whole table), so the
// last command wins regardless of which menu it came from. Toggles light up
// only when every cell in the scope agrees (mixed state shows none active).
function buildFormattingControls(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const els: HTMLElement[] = [];
  const { table, cells, seed, common } = scopeCells(ctx, scope);
  if (!table || !seed) return els;

  // Text alignment: label followed by left/center/right toggles. The alignment
  // glyphs are thin outlined frames, which the menu's blue washes out; they are
  // drawn black so they can be read.
  const kAlignIconColor = "#000";
  const aligns: { id: CellAlign; icon: string; title: TableUiStringId }[] = [
    { id: "start", icon: alignLeftIcon, title: "Format.Align.Left" },
    { id: "center", icon: alignCenterIcon, title: "Format.Align.Center" },
    { id: "end", icon: alignRightIcon, title: "Format.Align.Right" },
  ];
  const alignButtons: HTMLButtonElement[] = [];
  const refreshAlign = () => {
    const cur = common((c) => getCellAlign(c) || "center");
    alignButtons.forEach((b) => setToggleActive(b, !!cur && b.dataset.align === cur));
  };
  for (const a of aligns) {
    const b = makeIconToggle(
      a.icon,
      uiString(a.title),
      false,
      () => {
        applyAlignment(table, scope, cells(), a.id);
        refreshAlign();
      },
      kAlignIconColor,
    );
    b.dataset.align = a.id;
    alignButtons.push(b);
  }
  // Vertical alignment: three more toggles, on the same row to the right of the
  // horizontal ones.
  const vAligns: { id: CellVAlign; icon: string; title: TableUiStringId }[] = [
    { id: "top", icon: alignTopIcon, title: "Format.VAlign.Top" },
    { id: "center", icon: alignMiddleIcon, title: "Format.VAlign.Middle" },
    { id: "bottom", icon: alignBottomIcon, title: "Format.VAlign.Bottom" },
  ];
  const vAlignButtons: HTMLButtonElement[] = [];
  const refreshVAlign = () => {
    const cur = common((c) => getCellVAlign(c) || "center");
    vAlignButtons.forEach((b) => setToggleActive(b, !!cur && b.dataset.valign === cur));
  };
  for (const a of vAligns) {
    const b = makeIconToggle(
      a.icon,
      uiString(a.title),
      false,
      () => {
        applyVerticalAlignment(table, scope, cells(), a.id);
        refreshVAlign();
      },
      kAlignIconColor,
    );
    b.dataset.valign = a.id;
    vAlignButtons.push(b);
  }
  const offersAlign = menuOffers(ctx, "alignment");
  const offersVAlign = menuOffers(ctx, "verticalAlignment");
  if (offersAlign || offersVAlign) {
    const controls: HTMLElement[] = [];
    if (offersAlign) controls.push(...alignButtons);
    if (offersAlign && offersVAlign) {
      const gap = document.createElement("span");
      gap.style.flex = "0 0 10px";
      controls.push(gap);
    }
    if (offersVAlign) controls.push(...vAlignButtons);
    els.push(makeControlRow(uiString("Format.Alignment"), controls));
    if (offersAlign) refreshAlign();
    if (offersVAlign) refreshVAlign();
  }

  // Padding. Seeds from the scope's common value, or the first cell when mixed. The label names
  // what the padding surrounds, since a picture cell has no text to be padded.
  if (menuOffers(ctx, "padding"))
    els.push(
      makeSliderRow(
      paddingLabel(common((c) => getCurrentContentTypeId(c))),
      0,
      40,
      common((c) => effectivePaddingPx(c)) ?? effectivePaddingPx(seed),
      formatPixels,
      (v) => applyPadding(table, scope, cells(), v),
    ),
  );

  // Fill stands alone above the border group: it is the one color here that is
  // not an edge, so the scope tabs have nothing to say about it. Fill's table
  // scope falls back to the container color so a legacy table-level background
  // still shows as current. (common() maps "no cell has a fill" to null, which
  // must reach the table fallback — don't coalesce it to "" before the ?? chain.)
  const fillValue =
    common((c) => getCellBackground(c)) ??
    (scope === "table" ? getTableBackground(table) : null) ??
    "";
  if (menuOffers(ctx, "fill"))
    els.push(
      makeColorRow([
        {
          id: "fill",
          label: uiString("Format.Fill"),
          value: fillValue,
          onInput: (color) => applyFill(table, scope, cells(), color || null),
        },
      ]),
    );

  const borderGroup = buildBorderScopeGroup(ctx, scope, table, cells, seed);
  if (borderGroup) els.push(borderGroup);

  // Corners: corner radius (0/4/8/16) applied per cell.
  const cornerButtons: HTMLButtonElement[] = [];
  const refreshCorners = () => {
    const cur = common((c) => getCellCorners(c)?.radius ?? 0);
    cornerButtons.forEach((b) => setToggleActive(b, cur !== undefined && Number(b.dataset.radius) === cur));
  };
  for (const radius of [0, 4, 8, 16]) {
    const b = makeCornerToggle(radius, false, () => {
      applyCorners(table, scope, cells(), radius);
      refreshCorners();
    });
    b.dataset.radius = String(radius);
    cornerButtons.push(b);
  }
  if (menuOffers(ctx, "corners")) {
    els.push(makeControlRow(uiString("Format.Corners"), cornerButtons));
    refreshCorners();
  }

  return els;
}

// The formatting controls as a labeled sub-section (divider + "Format" header),
// used by all four menus.
function buildFormattingSection(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const controls = buildFormattingControls(ctx, scope);
  if (!controls.length) return [];
  return [makeDivider(), makeMenuHeader(uiString("Format.Heading")), ...controls];
}

// Format transfer, per scope. The Table menu keeps Copy/Paste properties (the
// clipboard is plain data, so it can carry formatting across pages and
// documents). The Cell/Row/Column menus instead offer "Paint format": it
// snapshots this scope's cells and enters a mode where every subsequent click
// stamps that pattern onto the clicked cell's matching scope.
function buildCopyPasteSection(ctx: MenuCtx, scope: FormattingScope): HTMLElement[] {
  const { table, cells, seed } = scopeCells(ctx, scope);
  if (!table || !seed) return [];
  if (scope === "table") {
    const items: HTMLElement[] = [];
    if (menuOffers(ctx, "copyProperties"))
      items.push(
        makeMenuItem(uiString("TableMenu.CopyProperties"), () => copyProperties(cells()), undefined, false, kCopyIconSvg),
      );
    if (menuOffers(ctx, "pasteProperties"))
      items.push(
        makeMenuItem(
          uiString("TableMenu.PasteProperties"),
          () => pasteProperties(table, scope, cells()),
          undefined,
          !hasCopiedProperties(),
          kPasteIconSvg,
        ),
      );
    return items.length ? [makeDivider(), ...items] : [];
  }
  if (!menuOffers(ctx, "paintFormat")) return [];
  return [
    makeDivider(),
    makeMenuItem(
      uiString("PaintFormat.Command"),
      () => enterPaintFormatMode(table, scope, cells()),
      undefined,
      false,
      kPaintIconSvg,
    ),
  ];
}

// Paint Format mode lives in paint-format.ts; re-exported here so existing
// importers (attach.ts, tests) keep working.
export { enterPaintFormatMode, exitPaintFormatMode, isPaintFormatModeActive } from "./paint-format";

// Border Brush mode lives in border-brush.ts; re-exported here beside Paint
// Format, the other modal click mode the menus enter.
export {
  enterBorderBrushMode,
  exitBorderBrushMode,
  isBorderBrushModeActive,
} from "./border-brush";

// The rows of the Format section, by the ids the host filters them under. The
// model does not describe these rows one by one yet, so it says the section is
// there when the host allows any of them; see CellMenuFormatControls.
const kFormatRowIds = [
  "alignment",
  "verticalAlignment",
  "padding",
  "fill",
  "borderColor",
  "borderStyle",
  "borderWeight",
  "corners",
];

/**
 * The Cell menu for `cell`, as data.
 *
 * These are the items the library's own Cell menu shows, in its order, already
 * filtered by setCellMenuItemFilter. A host renders them in a menu of its own
 * when the cell needs items the library knows nothing about beside them; see
 * setCellMenuOpenHandler in cell-menu-host.ts. The library's popup is built from
 * this same list, so the two menus offer the same things.
 *
 * Every item's `invoke` and `choose` acts on the cell this was asked about, so a
 * host may hold the list across a click of its own menu.
 */
export function getCellMenuItems(cell: HTMLElement | null): CellMenuItem[] {
  return cellMenuItems(buildMenuCtx(cell));
}

// The CellMenuItems component reads the items through this, rather than importing
// this module, which mounts the component.
setCellMenuItemsSource(getCellMenuItems);

function cellMenuItems(ctx: MenuCtx): CellMenuItem[] {
  const items: CellMenuItem[] = [];
  const { table, cells, seed } = scopeCells(ctx, "cell");
  const cell = ctx.cell;
  if (!table || !seed || !cell) return items;

  const choice = contentTypeChoice(ctx, "cell");
  if (choice) items.push(choice);

  const hostSection = hostMenuSectionFor("cell", [cell], table);
  if (hostSection !== undefined)
    items.push({ kind: "hostSection", id: "hostSection", group: "contentType", content: hostSection });

  if (kFormatRowIds.some((id) => menuOffers(ctx, id)))
    items.push({
      kind: "formatControls",
      id: "format",
      group: "format",
      label: tableUiStrings["Format.Heading"],
      labelId: "Format.Heading",
    });

  if (menuOffers(ctx, "paintFormat"))
    items.push({
      kind: "command",
      id: "paintFormat",
      group: "transfer",
      label: tableUiStrings["PaintFormat.Command"],
      labelId: "PaintFormat.Command",
      icon: kPaintIconSvg,
      enabled: true,
      invoke: () => enterPaintFormatMode(table, "cell", cells()),
    });

  // Each merge needs cells beyond the span's far edge to absorb, a column to
  // the right or a row below, and every one of them must be a plain 1x1 cell:
  // absorbing a cell that spans, or one already covered by a span, would leave
  // the slots it claimed hidden with nothing spanning them. Split needs a span
  // of either kind to reduce.
  const span = getSpan(cell);
  const spanX = span.x || 1;
  const spanY = span.y || 1;
  if (menuOffers(ctx, "merge"))
    items.push({
      kind: "command",
      id: "merge",
      group: "span",
      label: tableUiStrings["CellMenu.MergeRight"],
      labelId: "CellMenu.MergeRight",
      icon: cellMergeIcon,
      enabled: canGrowSpan(cell, 1, 0),
      invoke: () => menuMergeCell(cell),
    });
  if (menuOffers(ctx, "merge"))
    items.push({
      kind: "command",
      id: "mergeDown",
      group: "span",
      label: tableUiStrings["CellMenu.MergeDown"],
      labelId: "CellMenu.MergeDown",
      icon: cellMergeDownIcon,
      enabled: canGrowSpan(cell, 0, 1),
      invoke: () => menuMergeCellDown(cell),
    });
  if (menuOffers(ctx, "split"))
    items.push({
      kind: "command",
      id: "split",
      group: "span",
      label: tableUiStrings["CellMenu.Split"],
      labelId: "CellMenu.Split",
      icon: cellSplitIcon,
      enabled: spanX > 1 || spanY > 1,
      invoke: () => menuSplitCell(cell),
    });

  return items;
}

// The popup's Cell menu. The items are drawn by the CellMenuItems component, the
// same one a host puts in its own menu, so the popup and the host's menu cannot
// come to differ; this only mounts it and tells it how to reach the Format rows,
// which are still the widget's own DOM sliders and colour pickers.
function buildCellSection(ctx: MenuCtx): HTMLElement[] {
  const host = document.createElement("div");
  unmountCellSection = mountCellMenuItems(host, {
    cell: ctx.cell,
    closeMenu: closeMenuPopup,
    renderFormatControls: (container) => {
      for (const el of buildFormattingControls(ctx, "cell")) container.appendChild(el);
    },
  });
  // The component draws this section's heading itself, so there is no makeMenuHeader
  // here and every host shows the same heading.
  return [host];
}

function buildRowSection(ctx: MenuCtx): HTMLElement[] {
  return [
    makeMenuHeader(uiString("RowMenu.Heading")),
    // 1) adds
    makeMenuItem(uiString("RowMenu.AddAbove"), () => menuAddRow(0), undefined, false, kAddRowAboveIconSvg),
    makeMenuItem(uiString("RowMenu.AddBelow"), () => menuAddRow(1), undefined, false, kAddRowBelowIconSvg),
    // 2) moves
    makeMenuItem(uiString("RowMenu.MoveUp"), () => menuMoveRow(-1), undefined, ctx.row <= 0, kMoveUpIconSvg),
    makeMenuItem(
      uiString("RowMenu.MoveDown"),
      () => menuMoveRow(1),
      undefined,
      ctx.row >= ctx.rowCount - 1,
      kMoveDownIconSvg,
    ),
    // 3) size
    makeDivider(),
    buildSizeControl(ctx, "row"),
    // 4) content type + formatting, applied to every cell in the row
    ...buildContentTypeSection(ctx, "row"),
    ...buildHostSection(ctx, "row"),
    ...buildFormattingSection(ctx, "row"),
    ...buildCopyPasteSection(ctx, "row"),
    // 5) duplicate/delete, the last commands in the menu
    makeDivider(),
    makeMenuItem(uiString("RowMenu.Duplicate"), menuDuplicateRow, undefined, false, kCopyIconSvg),
    // A table must keep one row, so on a one-row table the command is disabled
    // rather than silently refused (removeRowAt asserts, and tryRemoveRow
    // swallows the throw).
    makeMenuItem(uiString("RowMenu.Delete"), tryRemoveRow, "row", ctx.rowCount <= 1, kTrashIconSvg),
    // 6) hint
    makeInfoNote(uiString("Menu.CellMenuNote")),
  ];
}

function buildColumnSection(ctx: MenuCtx): HTMLElement[] {
  return [
    makeMenuHeader(uiString("ColumnMenu.Heading")),
    // 1) adds
    makeMenuItem(uiString("ColumnMenu.AddLeft"), () => menuAddColumn(0), undefined, false, kAddColumnLeftIconSvg),
    makeMenuItem(uiString("ColumnMenu.AddRight"), () => menuAddColumn(1), undefined, false, kAddColumnRightIconSvg),
    // 2) moves
    makeMenuItem(uiString("ColumnMenu.MoveLeft"), () => menuMoveColumn(-1), undefined, ctx.col <= 0, kMoveLeftIconSvg),
    makeMenuItem(
      uiString("ColumnMenu.MoveRight"),
      () => menuMoveColumn(1),
      undefined,
      ctx.col >= ctx.colCount - 1,
      kMoveRightIconSvg,
    ),
    // 3) size
    makeDivider(),
    buildSizeControl(ctx, "column"),
    // 4) content type + formatting, applied to every cell in the column
    ...buildContentTypeSection(ctx, "column"),
    ...buildHostSection(ctx, "column"),
    ...buildFormattingSection(ctx, "column"),
    ...buildCopyPasteSection(ctx, "column"),
    // 5) duplicate/delete, the last commands in the menu
    makeDivider(),
    makeMenuItem(uiString("ColumnMenu.Duplicate"), menuDuplicateColumn, undefined, false, kCopyIconSvg),
    // See Delete Row: a table must keep one column.
    makeMenuItem(uiString("ColumnMenu.Delete"), tryRemoveColumn, "column", ctx.colCount <= 1, columnDeleteIcon),
    // 6) hint
    makeInfoNote(uiString("Menu.CellMenuNote")),
  ];
}

function buildTableSection(ctx: MenuCtx): HTMLElement[] {
  const els: HTMLElement[] = [makeMenuHeader(uiString("TableMenu.Heading"))];
  const table = ctx.table;
  if (table) {
    // Content type + formatting, applied to every cell in the table (the
    // Format section includes the Fill and Border color controls that used to
    // live directly in this section).
    els.push(...buildContentTypeSection(ctx, "table"));
    els.push(...buildHostSection(ctx, "table"));
    els.push(...buildFormattingSection(ctx, "table"));

    // Spacing sliders follow the Format section (right after Corners).
    els.push(
      makeSliderRow(
        uiString("TableMenu.HorizontalSpace"),
        0,
        40,
        firstPx(getGapX(table)[0]),
        formatPixels,
        (v) => {
          setGapX(table, `${v}px`);
          render(table);
        },
      ),
    );
    els.push(
      makeSliderRow(
        uiString("TableMenu.VerticalSpace"),
        0,
        40,
        firstPx(getGapY(table)[0]),
        formatPixels,
        (v) => {
          setGapY(table, `${v}px`);
          render(table);
        },
      ),
    );

    els.push(...buildCopyPasteSection(ctx, "table"));
  }
  els.push(makeDivider());
  els.push(makeMenuItem(uiString("TableMenu.CopyTable"), menuCopyTable, undefined, false, kCopyIconSvg));
  els.push(makeMenuItem(uiString("TableMenu.CutTable"), menuCutTable, undefined, false, kCutIconSvg));
  els.push(makeDivider());
  els.push(makeMenuItem(uiString("TableMenu.DeleteTable"), menuDeleteTable, undefined, false, kTrashIconSvg));
  if (table) els.push(...buildShrinkLimitSection(table));
  return els;
}

// The experimental choice of how wide a Shrink column may get beside an Expand
// column (ShrinkLimit in table-model.ts), one toggle per choice. It is for the
// development team to try, so its English is not offered to hosts for
// translation (it is not in tableUiStrings), and data-untranslated marks it for
// the test that checks every other string is.
const kShrinkLimitChoices: Array<{ limit: ShrinkLimit; name: string; tooltip: string }> = [
  {
    limit: "content",
    name: "One line",
    tooltip: "Shrink to allow the longest paragraph to fit on a single line",
  },
  { limit: "even-share", name: "Equal", tooltip: "No wider than an Expand column; longer text wraps" },
  { limit: "half-share", name: "Half", tooltip: "No wider than half an Expand column; longer text wraps" },
  { limit: "longest-word", name: "Word", tooltip: "As narrow as the longest word" },
];

function buildShrinkLimitSection(table: HTMLElement): HTMLElement[] {
  const toggles = kShrinkLimitChoices.map(({ limit, name, tooltip }) => {
    const toggle = makeTextToggle(name, tooltip, false, () => {
      tableHistoryManager.addHistoryEntry(
        table,
        { label: "Set Shrink Limit", detail: limit },
        () => setShrinkLimit(table, limit),
      );
      render(table);
      showChosen();
    });
    toggle.setAttribute("data-shrink-limit-choice", limit);
    return toggle;
  });
  const showChosen = () => {
    const current = getShrinkLimit(table);
    toggles.forEach((toggle) => setToggleActive(toggle, toggle.dataset.shrinkLimitChoice === current));
  };
  showChosen();
  const section = [
    makeDivider(),
    makeMenuHeader("Experiment"),
    makeControlRow("Width of Shrink columns beside Expand columns", toggles),
  ];
  section.forEach((el) => el.setAttribute("data-untranslated", "experiment"));
  return section;
}

const sectionBuilders: Record<SectionName, (ctx: MenuCtx) => HTMLElement[]> = {
  cell: buildCellSection,
  row: buildRowSection,
  column: buildColumnSection,
  table: buildTableSection,
};

// ----- Popup lifecycle -----
function onDocMouseDownForMenu(e: MouseEvent): void {
  const t = e.target as Node | null;
  if (!t) return;
  // While Border Brush is loaded, a press on a table is a stroke, and the menu
  // holds the brush the user is painting with, so it must stay open. The grip
  // strip drags it aside when it covers the edges being painted.
  if (
    isBorderBrushModeActive() &&
    t instanceof Element &&
    t.closest(".bloom-table")
  )
    return;
  if (
    (menuPopup && menuPopup.contains(t)) ||
    (colMenuPill && colMenuPill.contains(t)) ||
    (rowMenuPill && rowMenuPill.contains(t)) ||
    (tablePillTL && tablePillTL.contains(t))
  ) {
    return;
  }
  closeMenuPopup();
}

function onKeyDownForMenu(e: KeyboardEvent): void {
  if (e.key === "Escape") closeMenuPopup();
}

function closeMenuPopup(): void {
  // The loaded brush lives in the menu that loaded it, so it goes with it.
  exitBorderBrushMode();
  if (unmountCellSection) {
    unmountCellSection();
    unmountCellSection = null;
  }
  if (hostSectionInMenu) {
    hostSectionInMenu.tearDown();
    hostSectionInMenu = null;
  }
  menuResizeObserver?.disconnect();
  menuResizeObserver = null;
  if (menuPopup) {
    menuPopup.remove();
    menuPopup = null;
  }
  menuOpenId = null;
  menuTargetCell = null;
  document.removeEventListener("mousedown", onDocMouseDownForMenu, true);
  document.removeEventListener("keydown", onKeyDownForMenu, true);
}

// Open a pill's single-section menu (toggling closed if already open).
function togglePillMenu(kind: MenuKind, pill: HTMLButtonElement, id: string): void {
  if (menuPopup && menuOpenId === id) {
    closeMenuPopup();
    return;
  }
  // The menu serves the table this chrome was shown for. A document-wide
  // selected-cell lookup could hand the outer table's pill a cell of a nested
  // table, and every command in the menu would then act on that nested table.
  const sel = overlayTable ? ownSelectedCell(overlayTable) : null;
  openMenu([kind], { pill, kind }, id, sel);
}

type MenuAnchor =
  | { pill: HTMLButtonElement; kind: MenuKind }
  | { x: number; y: number };

function openMenu(
  sections: SectionName[],
  anchor: MenuAnchor,
  id: string,
  targetCell: HTMLElement | null,
): void {
  // Every menu opens here. None does while the host's translations are on their
  // way, so its English never shows first.
  if (!translationsAreReady()) return;
  closeMenuPopup();
  menuTargetCell = targetCell;
  const ctx = buildMenuCtx(targetCell);

  const popup = document.createElement("div");
  popup.setAttribute("data-btable-menu", sections.join("+"));
  // Appended to <body>; tag it so prepare-for-save strips it.
  popup.setAttribute("data-table-overlay", "menu");
  popup.setAttribute("role", "menu");
  Object.assign(popup.style, {
    position: "fixed",
    zIndex: kMenuZIndex,
    minWidth: "200px",
    background: "#fff",
    color: "#222",
    border: "1px solid rgba(0,0,0,0.15)",
    borderRadius: "8px",
    boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
    // Top padding is provided by the drag handle strip, which must sit flush
    // with the popup's top edge to stick correctly while the menu scrolls.
    padding: "0 0 4px",
    fontSize: "13px",
    fontFamily: "system-ui, sans-serif",
    userSelect: "none",
    // A menu taller than the window scrolls inside itself. Without this the
    // position clamp below can only pin the top edge to the window, and the
    // bottom items hang below the fold, unreachable. maxHeight is set per-open
    // in positionMenuAtPoint from the live window height. Declaring one
    // overflow axis makes the other compute to auto, so pin x to hidden.
    overflowY: "auto",
    overflowX: "hidden",
    // The maxHeight cap must bound the whole box; with the default content-box
    // the padding and border land on top of the cap and overshoot the window.
    boxSizing: "border-box",
  } as CSSStyleDeclaration);

  popup.appendChild(makeMenuDragHandle(popup));
  sections.forEach((name, i) => {
    if (i > 0) popup.appendChild(makeDivider());
    for (const el of sectionBuilders[name](ctx)) popup.appendChild(el);
  });

  document.body.appendChild(popup);
  menuPopup = popup;
  menuOpenId = id;
  if ("pill" in anchor) positionMenuAtPill(popup, anchor.pill, anchor.kind);
  else positionMenuAtPoint(popup, anchor.x, anchor.y);
  // A choice in the menu can change its height (a host's section redrawn for a
  // new content type), so keep it inside the window from where it now stands.
  menuResizeObserver = new ResizeObserver(() => {
    const r = popup.getBoundingClientRect();
    positionMenuAtPoint(popup, r.left, r.top);
  });
  menuResizeObserver.observe(popup);

  document.addEventListener("mousedown", onDocMouseDownForMenu, true);
  document.addEventListener("keydown", onKeyDownForMenu, true);
}

// The menu often opens on top of the very cells its commands affect. The grip
// strip at the popup's top edge lets the user drag the whole popup aside; it
// then stays where it was dropped until it closes (outside click or Escape,
// unchanged). The strip is sticky so it stays reachable while a tall menu
// scrolls inside itself.
function makeMenuDragHandle(popup: HTMLDivElement): HTMLDivElement {
  const handle = document.createElement("div");
  handle.setAttribute("data-btable-menu-handle", "");
  handle.title = uiString("Menu.DragHandle.Tooltip");
  handle.setAttribute("aria-hidden", "true");
  Object.assign(handle.style, {
    position: "sticky",
    top: "0",
    zIndex: "1",
    height: "20px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    // Windows' cursor for moving something: arrows pointing four ways.
    cursor: "move",
    background: "#fff",
    borderRadius: "8px 8px 0 0",
    touchAction: "none",
  } as CSSStyleDeclaration);
  // Six dots, the usual sign of something that can be dragged, in the colour
  // and with the hover backgrounds of Bloom's grip for dragging a table in the
  // text of a text box (Notion's block handle). Laid three across and two down
  // to fit the strip. The colour is the host's --drag-handle-color, the one
  // colour of all its drag grips; the mid grey fallback stays visible on the white menu.
  const grip = document.createElement("div");
  Object.assign(grip.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "24px",
    height: "16px",
    borderRadius: "4px",
    color: "var(--drag-handle-color, rgba(55, 53, 47, 0.45))",
    transition: "background-color 20ms ease-in",
  } as CSSStyleDeclaration);
  grip.innerHTML = `<svg viewBox="0 0 16 10" width="16" height="10" style="display:block;fill:currentColor">${[3, 8, 13]
    .flatMap((x) => [`<circle cx="${x}" cy="2.5" r="1.5"/>`, `<circle cx="${x}" cy="7.5" r="1.5"/>`])
    .join("")}</svg>`;
  handle.appendChild(grip);
  let hovered = false;
  let dragging = false;
  const showState = () => {
    grip.style.backgroundColor = dragging
      ? "rgba(55, 53, 47, 0.16)"
      : hovered
        ? "rgba(55, 53, 47, 0.08)"
        : "";
  };
  handle.addEventListener("pointerenter", () => {
    hovered = true;
    showState();
  });
  handle.addEventListener("pointerleave", () => {
    hovered = false;
    showState();
  });

  handle.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;
    // No focus steal and no text-selection start; the outside-click closer
    // ignores this mousedown anyway because the handle is inside the popup.
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const r = popup.getBoundingClientRect();
    handle.setPointerCapture(e.pointerId);
    dragging = true;
    showState();
    const onMove = (ev: PointerEvent) => {
      const left = r.left + ev.clientX - startX;
      const top = r.top + ev.clientY - startY;
      // The same 4px window clamp the open-time positioning uses.
      popup.style.left = `${Math.max(4, Math.min(left, window.innerWidth - popup.offsetWidth - 4))}px`;
      popup.style.top = `${Math.max(4, Math.min(top, window.innerHeight - popup.offsetHeight - 4))}px`;
    };
    const onUp = () => {
      dragging = false;
      showState();
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
  return handle;
}

function positionMenuAtPill(popup: HTMLDivElement, pill: HTMLButtonElement, kind: MenuKind): void {
  const r = pill.getBoundingClientRect();
  // The row pill sits right of its row; open further right, off the table. Column/table pills sit
  // above/at a corner; drop the menu down from them.
  positionMenuAtPoint(popup, kind === "row" ? r.right + 4 : r.left, kind === "row" ? r.top : r.bottom + 4);
}

function positionMenuAtPoint(popup: HTMLDivElement, x: number, y: number): void {
  // Bound the popup before measuring: the height cap changes offsetHeight,
  // and the clamp below must see the capped height.
  popup.style.maxHeight = `${Math.max(120, window.innerHeight - 8)}px`;
  const pw = popup.offsetWidth || 200;
  const ph = popup.offsetHeight || 0;
  const left = Math.max(4, Math.min(x, window.innerWidth - pw - 4));
  const top = Math.max(4, Math.min(y, window.innerHeight - ph - 4));
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}

// --- Menu operation handlers (operate on the menu's target cell / table) ---
function getMenuCell(): HTMLElement | null {
  // Scoped to the table the chrome serves: a document-wide selected-cell lookup
  // made the outer table's menus act on a nested table.
  return menuTargetCell ?? (overlayTable ? ownSelectedCell(overlayTable) : null);
}
function getMenuTable(): HTMLElement | null {
  const cell = getMenuCell();
  return (cell ? ownerTable(cell) : null) ?? overlayTable;
}

// Insert a column relative to the current cell. offset 0 = left (before),
// offset 1 = right (after). With no selection, falls back to the table edge.
function menuAddColumn(offset: number): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table) return;
  try {
    const controller = new BloomTable(table);
    if (cell) controller.addColumnAt(getRowAndColumn(table, cell).column + offset);
    else controller.addColumnAt(offset === 0 ? 0 : getTableInfo(table).columnCount);
    scheduleOverlayReposition();
  } catch {}
}

// Insert a row relative to the current cell. offset 0 = above (before),
// offset 1 = below (after). With no selection, falls back to the table edge.
function menuAddRow(offset: number): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table) return;
  try {
    const controller = new BloomTable(table);
    if (cell) controller.addRowAt(getRowAndColumn(table, cell).row + offset);
    else controller.addRowAt(offset === 0 ? 0 : getTableInfo(table).rowCount);
    scheduleOverlayReposition();
  } catch {}
}

function menuMoveRow(delta: number): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table || !cell) return;
  try {
    const { row } = getRowAndColumn(table, cell);
    const to = row + delta;
    if (to < 0 || to >= getTableInfo(table).rowCount) return;
    new BloomTable(table).moveRowAt(row, to);
    scheduleOverlayReposition();
  } catch {}
}

function menuMoveColumn(delta: number): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table || !cell) return;
  try {
    const { column } = getRowAndColumn(table, cell);
    const to = column + delta;
    if (to < 0 || to >= getTableInfo(table).columnCount) return;
    new BloomTable(table).moveColumnAt(column, to);
    scheduleOverlayReposition();
  } catch {}
}

function menuDuplicateRow(): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table || !cell) return;
  try {
    const { row } = getRowAndColumn(table, cell);
    new BloomTable(table).duplicateRowAt(row);
    scheduleOverlayReposition();
  } catch {}
}

function menuDuplicateColumn(): void {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table || !cell) return;
  try {
    const { column } = getRowAndColumn(table, cell);
    new BloomTable(table).duplicateColumnAt(column);
    scheduleOverlayReposition();
  } catch {}
}

// The span commands take the cell they act on, because the Cell menu's model
// hands them the cell it was built for; a host may invoke them from a menu of its
// own, long after the popup that would have held the target has gone.
function menuMergeCell(cellToActOn?: HTMLElement): void {
  const cell = cellToActOn ?? getMenuCell();
  const table = (cell ? ownerTable(cell) : null) ?? getMenuTable();
  if (!table || !cell) return;
  try {
    const controller = new BloomTable(table);
    const s = controller.getSpan(cell);
    controller.setSpan(cell, (s.x || 1) + 1, s.y || 1);
    scheduleOverlayReposition();
  } catch {}
}

function menuMergeCellDown(cellToActOn?: HTMLElement): void {
  const cell = cellToActOn ?? getMenuCell();
  const table = (cell ? ownerTable(cell) : null) ?? getMenuTable();
  if (!table || !cell) return;
  try {
    const controller = new BloomTable(table);
    const s = controller.getSpan(cell);
    controller.setSpan(cell, s.x || 1, (s.y || 1) + 1);
    scheduleOverlayReposition();
  } catch {}
}

function menuSplitCell(cellToActOn?: HTMLElement): void {
  const cell = cellToActOn ?? getMenuCell();
  const table = (cell ? ownerTable(cell) : null) ?? getMenuTable();
  if (!table || !cell) return;
  try {
    const controller = new BloomTable(table);
    const s = controller.getSpan(cell);
    // Reduce whichever direction the cell is actually merged in.
    const next = nextSplitSpan(s.x || 1, s.y || 1);
    if (!next) return;
    controller.setSpan(cell, next.x, next.y);
    scheduleOverlayReposition();
  } catch {}
}

// Copy and Cut put the SAVE form of the table on the clipboard, not its
// outerHTML: the live element carries edit-time state (the selection class, the
// bloom-current-table mark, the pointer-proximity class, minted anchor names),
// and a paste of that markup would claim to be selected and current.
// Returns false when building the copy threw (a host's clipboard copy adjuster
// may), so nothing was written.
function copyTableToClipboard(table: HTMLElement): boolean {
  try {
    void navigator.clipboard?.writeText(tableMarkupForClipboard(table));
    return true;
  } catch {
    return false;
  }
}

function menuCopyTable(): void {
  const table = getMenuTable();
  if (table) copyTableToClipboard(table);
}

function menuCutTable(): void {
  const table = getMenuTable();
  if (table && copyTableToClipboard(table)) removeTable(table);
}

function menuDeleteTable(): void {
  const table = getMenuTable();
  if (!table) return;
  removeTable(table);
}

// Delete a table as one undoable operation.
//
// A NESTED table's host cell goes back to being an empty text cell, in the same
// operation: one undo brings back both the table and the host cell's "table"
// content type. A TOP-LEVEL table leaves nothing behind — the element goes out
// of the document — and undo puts that same element back where it was, with its
// contents and its editing behavior intact (the element is never replaced, so
// its listeners survive).
export function removeTable(table: HTMLElement): void {
  hideEdgeOverlays();
  const hostCell = isNestedTable(table) ? hostCellOf(table) : null;

  if (hostCell) {
    const outer = ownerTable(hostCell);
    const done = tableHistoryManager.addHistoryEntry(table, "Delete Table", () => {
      // The "table" content type gave the host cell a tabindex so the cell
      // itself could be focused; a text cell focuses its editor instead.
      hostCell.removeAttribute("tabindex");
      // notifyHost=false: we are inside a history entry, and the change event's
      // handlers may run table operations, which the history manager refuses
      // while an entry is open. Dispatched below instead.
      setupContentsOfCell(hostCell, "text", false, false);
    });
    if (!done) return;
    dispatchCellContentChanged(hostCell, "text");
    if (outer) render(outer);
    // The selection was inside the table that just went away; put it on the
    // host cell, which also makes the outer table current again.
    selectCell(hostCell);
    scheduleOverlayReposition();
    return;
  }

  const parent = table.parentElement;
  const nextSibling = table.nextSibling;
  if (!parent) {
    table.remove();
    return;
  }
  tableHistoryManager.addHistoryEntry(
    table,
    "Delete Table",
    () => table.remove(),
    (deleted) => {
      parent.insertBefore(deleted, nextSibling);
      render(deleted);
    },
    // Redo replays a snapshot of the table's contents, which cannot express the
    // element leaving the document, so take it out again here.
    (deleted) => deleted.remove(),
  );
}

// Marks the table the pointer is near (the same active zone that reveals the
// pills). bloom-table-edit.css gates the edit-time chrome — selection outline,
// selected-cell tint, boundary hints — on this class, so all of it disappears
// together when the mouse leaves the table.
const kPointerNearClass = "bloom-pointer-near";

function showEdgeOverlays(table: HTMLElement) {
  // While painting formats, the pills stay hidden no matter which path
  // (focusin, contextmenu, proximity gate) tries to raise them.
  if (isPaintFormatModeActive()) return;
  if (overlayTable && overlayTable !== table) overlayTable.classList.remove(kPointerNearClass);
  table.classList.add(kPointerNearClass);
  overlayTable = table;
  ensureEdgeOverlays();
  // A table whose rows and columns the host fixes gets none of this chrome; the
  // pointer-near class above is still wanted, because that is what shows the
  // selected cell and the table's outline while the user works in it. No table
  // gets it while the host's translations are on their way, so its English never
  // shows first.
  const structural = translationsAreReady() && structuralChromeAllowed(table);
  // The clusters target the current row/column, so they only make sense when
  // one of THIS table's own cells is selected (a nested table's selection
  // doesn't count — its own overlays handle it).
  const hasSelection = structural && !!ownSelectedCell(table);
  if (colCluster) colCluster.style.display = hasSelection ? "flex" : "none";
  if (rowCluster) rowCluster.style.display = hasSelection ? "flex" : "none";
  // Table pills and the "+" add buttons are table-level, so they show whenever
  // the table is active (regardless of whether a cell is selected).
  if (tablePillTL) tablePillTL.style.display = structural ? "flex" : "none";
  if (colAddBtn) colAddBtn.style.display = structural ? "flex" : "none";
  if (rowAddBtn) rowAddBtn.style.display = structural ? "flex" : "none";
  // Apply anchor-based positioning
  applyAnchorPositioning(table);
}

// Entering Paint Format must drop the pills; paint-format.ts can't import
// hideEdgeOverlays directly (that would be a circular import), so it takes
// the callback. Function declarations hoist, so registering here at module
// scope is safe.
setPaintFormatOverlayHider(hideEdgeOverlays);

/**
 * Ask the gate installed with setStructuralChromeGate again about the table the
 * pointer is near, and show or hide its structural chrome to match. The library
 * asks only as the pointer arrives or the chrome moves, so a host whose answer
 * changes while the pointer rests on a table (one that learns the answer
 * asynchronously, after the page has loaded) calls this.
 */
export function refreshStructuralChrome(): void {
  if (overlayTable) showEdgeOverlays(overlayTable);
}

function hideEdgeOverlays() {
  overlayTable?.classList.remove(kPointerNearClass);
  if (colCluster) colCluster.style.display = "none";
  if (rowCluster) rowCluster.style.display = "none";
  if (tablePillTL) tablePillTL.style.display = "none";
  if (colAddBtn) colAddBtn.style.display = "none";
  if (rowAddBtn) rowAddBtn.style.display = "none";
  closeMenuPopup();
  overlayTable = null;
  hideDeletePreview();
  hideAddPreview();
  hidePillTargetPreview();
}

function scheduleOverlayReposition() {
  if (repositionRaf) cancelAnimationFrame(repositionRaf);
  repositionRaf = requestAnimationFrame(() => {
    repositionEdgeOverlays();
  });
}

function repositionEdgeOverlays() {
  // Only ever reposition the table the overlays are already on. Adopting a
  // table here (the selected cell's, or the document's first) made a plain
  // scroll or resize reveal an arbitrary table's pills with the pointer nowhere
  // near it; showEdgeOverlays (focus / proximity gate) is the only entry point
  // allowed to decide which table is active.
  const targetTable = overlayTable;
  if (!targetTable) return;
  if (!document.body.contains(targetTable)) {
    hideEdgeOverlays();
    return;
  }

  // Ensure wrappers remain configured for the current table anchor
  applyAnchorPositioning(targetTable);

  // If a delete preview is visible, reposition/update it to track row/column bounds
  if (deletePreviewVisible) {
    updateDeletePreviewGeometry();
  }
  // If an add preview is visible, reposition/update it as well
  if (addPreviewVisible) {
    updateAddPreviewGeometry();
  }
  // Same for the outline of the row/column/table a hovered pill would act on.
  if (pillTargetPreviewVisible) {
    updatePillTargetPreviewGeometry();
  }
}

// ===== Pointer-proximity visibility gate (expanded "active zone") =====
// We want the affordances hidden whenever the cursor isn't at the table — but the
// affordances themselves live in a gutter *outside* the table's cell content
// (corner pills sit ~14px out and span ~50px, edge "+" buttons ~8px out).
// Hiding on a literal table
// `mouseleave` would fire the instant the cursor crossed into that gutter to reach
// one — the classic "reach gap".
//
// Instead we gate on the cursor's position relative to an EXPANDED zone: the union
// of the table's visible-cell rects grown by kActiveZonePadding. That padding is
// comfortably larger than the farthest affordance offset (~64px at the corners),
// so moving toward any affordance keeps the cursor inside the zone. It's pure
// geometry evaluated on mousemove — there is no leave event and therefore no gap.
const kActiveZonePadding = 70; // px beyond cell-content bounds; must exceed the farthest affordance offset

let gateMouseX = 0;
let gateMouseY = 0;
let gateRaf = 0;
let gateInstalled = false; // independent of `installed` so the listener is added exactly once

function pointerInActiveZone(table: HTMLElement, x: number, y: number): boolean {
  const b = visibleCellBounds(table);
  if (!b) return false;
  const pad = kActiveZonePadding;
  return x >= b.minL - pad && x <= b.maxR + pad && y >= b.minT - pad && y <= b.maxB + pad;
}

function updateProximityGate(): void {
  // While painting formats, the pills stay out of the way entirely. Border
  // Brush takes no such branch, here or in applyAnchorPositioning: hiding the
  // overlays calls hideEdgeOverlays, which closes the popup, and the brush is
  // loaded from that popup. The pills are left exactly as they are.
  if (isPaintFormatModeActive()) {
    if (overlayTable) hideEdgeOverlays();
    return;
  }
  // Keep the affordances up while a menu is open — the popup commonly extends
  // past the active zone, so the cursor would read as "outside" while the user
  // is still interacting with it.
  if (menuPopup) return;

  // Selection, not the pointer, decides WHICH table the chrome serves: the
  // current table is the one that owns the selected cell. The pointer only
  // decides whether that table's chrome is visible. (Innermost-wins used to
  // pick the target here, which is how a nested table stole the outer table's
  // pills while the pointer was anywhere near it.)
  const current = currentTable();
  const matches = Array.from(document.querySelectorAll<HTMLElement>(".bloom-table")).filter((t) =>
    pointerInActiveZone(t, gateMouseX, gateMouseY),
  );
  let near: HTMLElement | null = null;
  if (current && matches.includes(current)) {
    near = current;
  } else {
    // No current table under the pointer. A table in a different tree may still
    // reveal its chrome on hover, which is how an untouched page is discovered
    // at all — but only a TOP-LEVEL one: a nested table gets chrome only while
    // it is current, and an ancestor of the current table getting it would
    // contradict "the chrome serves the table you are in".
    const unrelated = matches.filter(
      (t) =>
        !isNestedTable(t) && (!current || !(t.contains(current) || current.contains(t))),
    );
    // Prefer a table whose own cells are under the pointer over one that is
    // merely within reach of its gutter.
    near =
      unrelated.find((t) => {
        const b = visibleCellBounds(t);
        return (
          !!b &&
          gateMouseX >= b.minL &&
          gateMouseX <= b.maxR &&
          gateMouseY >= b.minT &&
          gateMouseY <= b.maxB
        );
      }) ??
      unrelated[0] ??
      null;
  }

  if (near) {
    // Re-show even for the current table if its pointer-near class is missing
    // (e.g. a re-render replaced the class list while the table stayed active).
    if (near !== overlayTable || !near.classList.contains(kPointerNearClass)) {
      showEdgeOverlays(near);
    }
  } else if (overlayTable) {
    hideEdgeOverlays();
  }
}

// Named (not inline) so resetTableSizeButtons can remove it again: an
// anonymous closure here would keep driving the gate after a reset, rebuilding
// the very overlay DOM the reset just cleared.
function onMouseMoveForProximityGate(e: MouseEvent): void {
  gateMouseX = e.clientX;
  gateMouseY = e.clientY;
  // Coalesce bursts of mousemove into one evaluation per frame.
  if (typeof requestAnimationFrame !== "function") {
    updateProximityGate();
    return;
  }
  if (gateRaf) return;
  gateRaf = requestAnimationFrame(() => {
    gateRaf = 0;
    updateProximityGate();
  });
}

function installProximityGate(): void {
  if (gateInstalled) return;
  gateInstalled = true;
  document.addEventListener("mousemove", onMouseMoveForProximityGate, { passive: true });
}

// Removes anchor names that were NOT minted this session from `root` and its
// descendants. Called on attach: content loaded from a save (or pasted in)
// can carry anchor names baked by a previous session, and those collide with
// this session's counter (which restarts at 0), making pills anchor to the
// wrong cell. Names minted this session are left alone (re-attach case).
export function scrubStaleAnchorNames(root: HTMLElement): void {
  const scrub = (el: HTMLElement) => {
    const name = el.dataset.btableAnchorName;
    if (!name || mintedAnchorNames.has(name)) return;
    el.style.removeProperty("anchor-name");
    delete el.dataset.btableAnchorName;
  };
  scrub(root);
  root.querySelectorAll<HTMLElement>("[data-btable-anchor-name]").forEach(scrub);
}

// Create or retrieve a unique anchor-name for an element. Only names minted in
// THIS session may be reused: content loaded from saved/undo HTML can carry
// stale anchor names (removeTableEditingArtifacts strips them, but hosts may
// have older saves, and history restores raw innerHTML), and a stale
// --btable-cell-N would collide with a freshly minted one, anchoring the pills
// to whichever other element holds the same name.
function getElementAnchorName(el: HTMLElement, key: string, prefix: string): string {
  const existing = (el.dataset as any)[key] as string | undefined;
  if (existing && mintedAnchorNames.has(existing)) return existing;
  const name = `--${prefix}-${++anchorCounter}`;
  mintedAnchorNames.add(name);
  (el.style as any).anchorName = name;
  el.style.setProperty("anchor-name", name);
  (el.dataset as any)[key] = name;
  return name;
}

/**
 * How much further right than usual the row cluster goes, so that it does not
 * sit on the column "+" (which is right of the table, centered on the table's
 * height). 0 unless the selected row's midline is near enough the table's that
 * the two would overlap; then the width of the "+" plus a gap.
 */
export function rowClusterOffsetPastColumnAdd(
  rowMidY: number,
  tableMidY: number,
  clusterHeight: number,
  columnAddSize: { width: number; height: number },
  gap: number,
): number {
  // Overlapping, or closer than half a gap apart.
  const overlaps = Math.abs(rowMidY - tableMidY) < (clusterHeight + columnAddSize.height + gap) / 2;
  return overlaps ? columnAddSize.width + gap : 0;
}

// Anchor the two contextual clusters (and the corner handle) to the current
// selection. The column cluster sits above the selected column; the row cluster
// sits to the right of the selected row. Not the left: a host often shows a page
// whose left edge is the window's left edge, and a table that fills the page
// would leave a pill on the left nowhere to show.
function applyAnchorPositioning(table: HTMLElement) {
  // Repositioning re-decides visibility; while Paint Format is active the
  // overlays must stay hidden no matter what triggers a reposition.
  if (isPaintFormatModeActive()) {
    hideEdgeOverlays();
    return;
  }
  // A reposition re-decides visibility, so the host's answer for this table has
  // to be asked here as well as in showEdgeOverlays, and so do the translations.
  const structural = translationsAreReady() && structuralChromeAllowed(table);
  const gap = 8; // px
  let rows = 0,
    cols = 0;
  try {
    const info = getTableInfo(table);
    rows = info.rowCount;
    cols = info.columnCount;
  } catch {}

  // Resolve the selected cell's row/column; clusters anchor to the edge cell of
  // that line (top cell for the column, last cell for the row). The selected
  // cell must be one of THIS table's own cells — a querySelector would also
  // match a cell of a nested table, whose position can't be resolved against
  // this table, and the pills would silently anchor to cell (0,0).
  const selected = ownSelectedCell(table);
  let selRow = 0,
    selCol = 0;
  if (selected) {
    try {
      const pos = getRowAndColumn(table, selected);
      selRow = pos.row;
      selCol = pos.column;
    } catch {}
  }
  // Each pill takes two cells along its line. `edge` covers the slot at the
  // table's edge, the one the pill sits outside: the cell that covers the slot,
  // not the one in it, since under a span the slot holds a hidden .bloom-skip
  // cell, which anchor() cannot resolve against. `center` covers the selected
  // line alone and the pill is centred on it: a cell merged across several rows
  // (columns) would centre it on all of them, away from the line its menu acts on.
  // `covers` runs along the line starting at the edge.
  type PillCells = { edge: HTMLElement; center: HTMLElement } | null;
  const pillCells = (covers: (SpanCover | null)[], span: "spanX" | "spanY"): PillCells => {
    const edge = covers[0]?.anchor;
    if (!edge) return null;
    return { edge, center: covers.find((cover) => cover?.[span] === 1)?.anchor ?? edge };
  };
  let colCells: PillCells = null;
  let rowCells: PillCells = null;
  if (selected && rows && cols) {
    const grid = buildGrid(table);
    colCells = pillCells(Array.from({ length: rows }, (_, r) => grid.coverAt(r, selCol)), "spanX");
    rowCells = pillCells(Array.from({ length: cols }, (_, c) => grid.coverAt(selRow, cols - 1 - c)), "spanY");
  }

  // The table-level affordances are positioned relative to the table's *cell
  // content* bounds (not the layout box, which can be much larger than the
  // hugging cells): the union rect of the visible cells. A spanning cell's
  // rect covers the area its skipped neighbours would, so this is robust to
  // spans too.
  const b = visibleCellBounds(table);

  // The column "+" also sits right of the table, centered on the table's height.
  // When the selected row is level with it, the row cluster goes past it instead
  // of on top of it.
  let rowClusterExtraOffset = 0;
  if (b && rowCells && rowCluster && colAddBtn) {
    const cellRect = rowCells.center.getBoundingClientRect();
    const addRect = colAddBtn.getBoundingClientRect();
    // The row cluster's midline, held inside the visible table as anchorTo holds it.
    const rowMidY = Math.min(Math.max((cellRect.top + cellRect.bottom) / 2, b.minT), b.maxB);
    // A hidden element measures 0, so fall back to the pills' usual sizes.
    rowClusterExtraOffset = rowClusterOffsetPastColumnAdd(
      rowMidY,
      (b.minT + b.maxB) / 2,
      rowCluster.getBoundingClientRect().height || 28,
      { width: addRect.width || 30, height: addRect.height || 20 },
      gap,
    );
  }
  // Measured here, before any style is written, so that it costs no extra layout;
  // a hidden cluster measures 0, so fall back to the pill's usual height.
  const colClusterHeight = colCluster?.getBoundingClientRect().height || 20;

  const anchorTo =(prox: ProximityDiv | null, cells: PillCells, side: "top" | "right") => {
    if (!prox || !cells) return;
    const el = prox.element;
    el.style.position = "fixed";
    const a = getElementAnchorName(cells.edge, "btableAnchorName", "btable-cell");
    const c = getElementAnchorName(cells.center, "btableAnchorName", "btable-cell");
    (el.style as any).positionAnchor = a;
    el.style.setProperty("position-anchor", a);
    el.style.left = "";
    el.style.top = "";
    el.style.right = "";
    el.style.bottom = "";
    // Each edge the cell offers is held inside the visible part of the table
    // (b): a cell that runs past a clipping ancestor would otherwise put its pill
    // beside cells nobody can see, outside the zone where the pills stay shown.
    // b is in viewport coordinates, which is what anchor() resolves to for a
    // fixed element.
    if (side === "top") {
      // Above the column, centered on its horizontal midline. The pill is drawn
      // upward from this point, so it never comes closer to the window's top than
      // its own height: with no room above the table (a host page with no top
      // margin), it overlaps the table's top edge instead of being cut off.
      const top = b ? `max(anchor(top), ${b.minT}px)` : "anchor(top)";
      (el.style as any).top = `max(calc(${top} - ${gap}px), ${colClusterHeight}px)`;
      const center = `anchor(${c} center)`;
      (el.style as any).left = b ? `clamp(${b.minL}px, ${center}, ${b.maxR}px)` : center;
      el.style.transform = "translate(-50%, -100%)";
    } else {
      // Right of the row, centered on its vertical midline.
      const right = b ? `min(anchor(right), ${b.maxR}px)` : "anchor(right)";
      (el.style as any).left = `calc(${right} + ${gap + rowClusterExtraOffset}px)`;
      const center = `anchor(${c} center)`;
      (el.style as any).top = b ? `clamp(${b.minT}px, ${center}, ${b.maxB}px)` : center;
      el.style.transform = "translate(0, -50%)";
    }
  };

  // Clusters only make sense anchored to a selected row/column. Re-evaluate
  // their visibility on EVERY reposition (not just showEdgeOverlays): an
  // operation that clears the selection or removes the anchored cell must hide
  // the "..." pill, otherwise anchorTo() early-returns and leaves it stranded
  // mid-table (the "phantom" affordance).
  if (colCluster) colCluster.style.display = structural && colCells ? "flex" : "none";
  if (rowCluster) rowCluster.style.display = structural && rowCells ? "flex" : "none";
  anchorTo(proxColCluster, colCells, "top");
  anchorTo(proxRowCluster, rowCells, "right");

  const haveBounds = b !== null;
  const placePill = (prox: ProximityDiv | null, left: number, top: number, transform: string) => {
    if (!prox) return;
    const el = prox.element;
    el.style.position = "fixed";
    el.style.removeProperty("position-anchor");
    (el.style as any).positionAnchor = "";
    el.style.right = "";
    el.style.bottom = "";
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.transform = transform;
  };
  // The table-level affordances (corner pills, "+" buttons) are
  // only meaningful when the table has rendered cells. Hide them when bounds are
  // degenerate so they don't strand mid-viewport during a transient relayout.
  const showTableLevel = structural && haveBounds;
  if (tablePillTL) tablePillTL.style.display = showTableLevel ? "flex" : "none";
  if (colAddBtn) colAddBtn.style.display = showTableLevel ? "flex" : "none";
  if (rowAddBtn) rowAddBtn.style.display = showTableLevel ? "flex" : "none";
  if (b) {
    const { minL, minT, maxR, maxB } = b;
    // "+" add buttons hug the table edges, centered on the table's content box.
    const midX = (minL + maxR) / 2;
    const midY = (minT + maxB) / 2;

    // Row "+" below the table, horizontally centered.
    placePill(proxRowAdd, midX, maxB + gap, "translate(-50%, 0)");
    // Column "+" to the right of the table, vertically centered.
    placePill(proxColAdd, maxR + gap, midY, "translate(0, -50%)");

    // Table pill: sits *below* the table so that opening its menu (which drops
    // downward) doesn't cover the table contents being edited. It shares the
    // band below the table with the row "+" add button (centered there), so
    // slide the pill sideways to clear it — preferring left, and falling back
    // to the right only when the left position would run off the table's edge.
    let tablePillX = midX;
    if (tablePillTL && rowAddBtn) {
      const tablePillW = tablePillTL.getBoundingClientRect().width || 50;
      const rowAddW = rowAddBtn.getBoundingClientRect().width || 30;
      const minClear = tablePillW / 2 + rowAddW / 2 + 8; // keep an 8px gap
      const leftPos = midX - minClear;
      tablePillX = leftPos >= minL ? leftPos : midX + minClear;
      // Don't let the shifted pill drift past the table's own edges.
      tablePillX = Math.max(minL, Math.min(maxR, tablePillX));
    }
    placePill(proxTablePillTL, tablePillX, maxB + gap, "translate(-50%, 0)");
  }

  placeScrollRoomMarker();
}

// The pills and "+" buttons are position: fixed, so they add nothing to how far
// the document scrolls. A table that runs to the right or bottom edge of a host's
// page puts some of them past that edge, and in a window smaller than the page
// they could never be scrolled into view. This invisible element sits just past
// the furthest of them, in document coordinates, so the document scrolls that far.
// It stays where it is while the pills are hidden: the proximity gate hides them
// whenever the pointer strays from the table, and taking the room away then would
// shrink the document and jump the view under someone who is scrolling.
let scrollRoomMarker: HTMLDivElement | null = null;
const kScrollRoomMargin = 8; // px beyond the furthest pill

function placeScrollRoomMarker(): void {
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  for (const el of [colCluster, rowCluster, tablePillTL, colAddBtn, rowAddBtn]) {
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue; // hidden
    maxRight = Math.max(maxRight, r.right);
    maxBottom = Math.max(maxBottom, r.bottom);
  }
  if (!isFinite(maxRight)) return;
  if (!scrollRoomMarker) {
    scrollRoomMarker = document.createElement("div");
    // prepare-for-save strips every element carrying this attribute.
    scrollRoomMarker.setAttribute("data-table-overlay", "scroll-room");
    Object.assign(scrollRoomMarker.style, {
      position: "absolute",
      width: "1px",
      height: "1px",
      visibility: "hidden",
      pointerEvents: "none",
    } as CSSStyleDeclaration);
    document.body.appendChild(scrollRoomMarker);
  }
  // Only write a changed value: a write makes the browser lay the page out again.
  const left = `${Math.round(maxRight + window.scrollX + kScrollRoomMargin - 1)}px`;
  const top = `${Math.round(maxBottom + window.scrollY + kScrollRoomMargin - 1)}px`;
  if (scrollRoomMarker.style.left !== left) scrollRoomMarker.style.left = left;
  if (scrollRoomMarker.style.top !== top) scrollRoomMarker.style.top = top;
}

// The table-edge "+" buttons always append at the far edge of the table,
// regardless of which cell is selected. (Use the row/column menus to insert
// relative to the current cell.) The new row/column inherits ALL settings of
// the adjacent one — the last row/column, not the selected one.
// Both act on overlayTable — the table this chrome was shown for. Reading a
// document-wide `.cell--selected` here made the OUTER table's "+" add a column
// to a NESTED table whose cell still held the selection.
function tryInsertColumnRight() {
  const table = overlayTable;
  if (!table) return;
  try {
    const widths = getColumnWidths(table);
    new BloomTable(table).addColumnAt(widths.length, widths.length > 0 ? widths.length - 1 : undefined);
    scheduleOverlayReposition();
  } catch {}
}

function tryInsertRowBelow() {
  const table = overlayTable;
  if (!table) return;
  try {
    const heights = getRowHeights(table);
    new BloomTable(table).addRowAt(heights.length, heights.length > 0 ? heights.length - 1 : undefined);
    scheduleOverlayReposition();
  } catch {}
}

function tryRemoveColumn() {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table) return;
  try {
    const controller = new BloomTable(table);
    if (cell) {
      const { column } = getRowAndColumn(table, cell);
      controller.removeColumnAt(column);
    }
    scheduleOverlayReposition();
  } catch {}
}

function tryRemoveRow() {
  const cell = getMenuCell();
  const table = getMenuTable();
  if (!table) return;
  try {
    const controller = new BloomTable(table);
    if (cell) {
      const { row } = getRowAndColumn(table, cell);
      controller.removeRowAt(row);
    }
    scheduleOverlayReposition();
  } catch {}
}

// ===== Delete Hover Preview =====
function ensureDeletePreviewDiv(): HTMLDivElement {
  if (deletePreviewDiv) return deletePreviewDiv;
  const div = document.createElement("div");
  Object.assign(div.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: "0px",
    height: "0px",
    pointerEvents: "none",
    zIndex: kOverlayHighlightZIndex, // just below the buttons
    display: "none",
  } as CSSStyleDeclaration);
  // Create an SVG with two diagonal lines (red X)
  div.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" preserveAspectRatio="none">
      <line x1="0" y1="0" x2="100%" y2="100%" stroke="#e53935" stroke-width="2" stroke-linecap="round" />
      <line x1="100%" y1="0" x2="0" y2="100%" stroke="#e53935" stroke-width="2" stroke-linecap="round" />
    </svg>`;
  div.setAttribute("data-table-overlay", "delete-preview");
  document.body.appendChild(div);
  deletePreviewDiv = div;
  return div;
}

// The cell the delete preview must measure: the very cell tryRemoveRow /
// tryRemoveColumn will act on, and only when it belongs to the table the
// overlays are tracking. A document-wide `.cell--selected` lookup could return a
// cell of another (e.g. nested) table, which getRowAndColumn then rejects with a
// throw from inside a mouseenter handler.
function deletePreviewCell(): HTMLElement | null {
  const table = overlayTable;
  if (!table) return null;
  const cell = menuTargetCell ?? ownSelectedCell(table);
  if (!cell || cell.parentElement !== table) return null;
  return cell;
}

function showDeletePreview(kind: PreviewKind) {
  if (!overlayTable) return;
  if (!deletePreviewCell()) return;
  currentPreviewKind = kind;
  const div = ensureDeletePreviewDiv();
  deletePreviewVisible = true;
  updateDeletePreviewGeometry();
  div.style.display = "block";
}

function hideDeletePreview() {
  deletePreviewVisible = false;
  currentPreviewKind = null;
  if (deletePreviewDiv) deletePreviewDiv.style.display = "none";
}

function updateDeletePreviewGeometry() {
  if (!deletePreviewVisible || !overlayTable || !deletePreviewDiv) return;
  const target = deletePreviewCell();
  if (!target) {
    hideDeletePreview();
    return;
  }
  const { row, column } = getRowAndColumn(overlayTable, target);
  // Find all visible cells and compute bounds for the target row/column
  const cells: HTMLElement[] = Array.from(overlayTable.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains("bloom-cell"),
  );
  let minLeft = Infinity,
    maxRight = -Infinity,
    minTop = Infinity,
    maxBottom = -Infinity;
  for (const cell of cells) {
    const { row: r, column: c } = getRowAndColumn(overlayTable, cell);
    const match = currentPreviewKind === "row" ? r === row : c === column;
    if (!match) continue;
    const rect = cell.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.left < minLeft) minLeft = rect.left;
    if (rect.right > maxRight) maxRight = rect.right;
    if (rect.top < minTop) minTop = rect.top;
    if (rect.bottom > maxBottom) maxBottom = rect.bottom;
  }
  if (!isFinite(minLeft) || !isFinite(maxRight) || !isFinite(minTop) || !isFinite(maxBottom)) {
    hideDeletePreview();
    return;
  }
  const left = Math.round(window.scrollX + minLeft);
  const top = Math.round(window.scrollY + minTop);
  const width = Math.round(maxRight - minLeft);
  const height = Math.round(maxBottom - minTop);
  Object.assign(deletePreviewDiv.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    display: "block",
  } as CSSStyleDeclaration);
}

// ===== Add Hover Preview (pulsing bar) =====
let addPreviewDiv: HTMLDivElement | null = null;
let addPreviewVisible = false;
let currentAddKind: PreviewKind | null = null;
let currentAddPosition: "above" | "below" | "left" | "right" | null = null;

function ensureAddPreviewDiv(): HTMLDivElement {
  if (addPreviewDiv) return addPreviewDiv;
  const div = document.createElement("div");
  Object.assign(div.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: "0px",
    height: "0px",
    pointerEvents: "none",
    zIndex: kOverlayHighlightZIndex,
    display: "none",
    backgroundColor: kBloomBlue,
    opacity: "0.6",
    animation: "btable-pulse 2.8s ease-in-out infinite",
    borderRadius: "3px",
  } as CSSStyleDeclaration);
  div.setAttribute("data-table-overlay", "add-preview");
  document.body.appendChild(div);
  addPreviewDiv = div;
  return div;
}

function showAddPreview(kind: PreviewKind, position: "above" | "below" | "left" | "right") {
  if (!overlayTable) return;
  currentAddKind = kind;
  currentAddPosition = position;
  const div = ensureAddPreviewDiv();
  addPreviewVisible = true;
  updateAddPreviewGeometry();
  div.style.display = "block";
}

function hideAddPreview() {
  addPreviewVisible = false;
  currentAddKind = null;
  currentAddPosition = null;
  if (addPreviewDiv) addPreviewDiv.style.display = "none";
}

function updateAddPreviewGeometry() {
  if (!addPreviewVisible || !overlayTable || !addPreviewDiv) return;
  if (!currentAddKind || !currentAddPosition) return;
  // The edge "+" buttons always append at the FAR edge of the table, whatever is
  // selected (see tryInsertRowBelow / tryInsertColumnRight), so the preview bar
  // spans the whole table and sits on the table's own boundary. Measuring the
  // selected row/column instead drew the bar in the wrong place, and threw when
  // the selected cell belonged to a different table than overlayTable.
  const b = visibleCellBounds(overlayTable);
  if (!b) {
    hideAddPreview();
    return;
  }
  const { minL: minLeft, maxR: maxRight, minT: minTop, maxB: maxBottom } = b;

  if (currentAddKind === "row") {
    const boundary = currentAddPosition === "above" ? minTop : maxBottom;
    const left = Math.round(window.scrollX + minLeft);
    const width = Math.round(maxRight - minLeft);
    const top = Math.round(window.scrollY + boundary - kAddPreviewThickness / 2);
    const height = kAddPreviewThickness;
    Object.assign(addPreviewDiv.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      display: "block",
    } as CSSStyleDeclaration);
  } else {
    const boundary = currentAddPosition === "left" ? minLeft : maxRight;
    const top = Math.round(window.scrollY + minTop);
    const height = Math.round(maxBottom - minTop);
    const left = Math.round(window.scrollX + boundary - kAddPreviewThickness / 2);
    const width = kAddPreviewThickness;
    Object.assign(addPreviewDiv.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      display: "block",
    } as CSSStyleDeclaration);
  }
}

// ===== Pill Target Preview (outline of the row / column / table a menu acts on) =====
// Hovering a "..." pill outlines what its menu will affect, so the user can see
// the scope before opening it: the selected cell's column (full table height),
// its row (full table width), or the whole current table. Same blue and opacity
// as the add preview bar above, so the two read as one system.
let pillTargetPreviewDiv: HTMLDivElement | null = null;
let pillTargetPreviewVisible = false;
let currentPillTargetKind: MenuKind | null = null;
const kPillTargetPreviewBorder = 3; // px

function ensurePillTargetPreviewDiv(): HTMLDivElement {
  if (pillTargetPreviewDiv) return pillTargetPreviewDiv;
  const div = document.createElement("div");
  Object.assign(div.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: "0px",
    height: "0px",
    pointerEvents: "none",
    zIndex: kOverlayHighlightZIndex,
    display: "none",
    border: `${kPillTargetPreviewBorder}px solid ${kBloomBlue}`,
    opacity: "0.6",
    borderRadius: "3px",
    // The border must sit inside the measured track bounds, so the outline
    // covers the affected cells exactly rather than a few px more.
    boxSizing: "border-box",
  } as CSSStyleDeclaration);
  div.setAttribute("data-table-overlay", "pill-target-preview");
  document.body.appendChild(div);
  pillTargetPreviewDiv = div;
  return div;
}

function showPillTargetPreview(kind: MenuKind) {
  if (!overlayTable) return;
  // While a menu is open its own contents say what it acts on, and the click
  // that opened it took the outline down; re-entering the pill must not raise it.
  if (menuPopup) return;
  // The row and column menus need one of THIS table's own cells to act on; the
  // table menu acts on the table itself and needs no selection.
  if (kind !== "table" && !ownSelectedCell(overlayTable)) return;
  currentPillTargetKind = kind;
  const div = ensurePillTargetPreviewDiv();
  pillTargetPreviewVisible = true;
  updatePillTargetPreviewGeometry();
  if (pillTargetPreviewVisible) div.style.display = "block";
}

function hidePillTargetPreview() {
  pillTargetPreviewVisible = false;
  currentPillTargetKind = null;
  if (pillTargetPreviewDiv) pillTargetPreviewDiv.style.display = "none";
}

function updatePillTargetPreviewGeometry() {
  if (!pillTargetPreviewVisible || !overlayTable || !pillTargetPreviewDiv) return;
  const kind = currentPillTargetKind;
  if (!kind) return;
  const table = overlayTable;
  // getCellsInScope is the one reader of "which cells does a row/column/table
  // scope cover", and it already counts a spanning cell as part of every row
  // and column it covers.
  const cell = kind === "table" ? null : ownSelectedCell(table);
  const cells = getCellsInScope(table, kind, cell);
  let minLeft = Infinity,
    maxRight = -Infinity,
    minTop = Infinity,
    maxBottom = -Infinity;
  for (const c of cells) {
    const rect = c.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.left < minLeft) minLeft = rect.left;
    if (rect.right > maxRight) maxRight = rect.right;
    if (rect.top < minTop) minTop = rect.top;
    if (rect.bottom > maxBottom) maxBottom = rect.bottom;
  }
  // A column outline runs the full height of the table, and a row outline its
  // full width, even where a row or column holds no laid-out cell of its own.
  const bounds = visibleCellBounds(table);
  if (bounds) {
    if (kind === "column") {
      minTop = Math.min(minTop, bounds.minT);
      maxBottom = Math.max(maxBottom, bounds.maxB);
    } else if (kind === "row") {
      minLeft = Math.min(minLeft, bounds.minL);
      maxRight = Math.max(maxRight, bounds.maxR);
    }
  }
  if (!isFinite(minLeft) || !isFinite(maxRight) || !isFinite(minTop) || !isFinite(maxBottom)) {
    hidePillTargetPreview();
    return;
  }
  Object.assign(pillTargetPreviewDiv.style, {
    left: `${Math.round(window.scrollX + minLeft)}px`,
    top: `${Math.round(window.scrollY + minTop)}px`,
    width: `${Math.round(maxRight - minLeft)}px`,
    height: `${Math.round(maxBottom - minTop)}px`,
    display: "block",
  } as CSSStyleDeclaration);
}

// Hover handlers for one pill. Attached once per pill element (the pills are
// created once and reused), and the preview also goes away on the click that
// opens the menu.
function attachPillTargetPreview(pill: HTMLButtonElement, kind: MenuKind): void {
  pill.addEventListener("mouseenter", () => showPillTargetPreview(kind));
  pill.addEventListener("mouseleave", hidePillTargetPreview);
}

/** What the padding slider is called, given the content type every selected cell shares. */
export function paddingLabel(contentTypeId: string | undefined): string {
  const byContentType: Record<string, TableUiStringId> = {
    text: "Format.Padding.Text",
    image: "Format.Padding.Image",
    video: "Format.Padding.Video",
    table: "Format.Padding.Table",
  };
  const id = contentTypeId ? byContentType[contentTypeId] : undefined;
  return uiString(id ?? "Format.Padding.Cell");
}

// A slider readout in pixels.
function formatPixels(value: number): string {
  return uiString("Units.Pixels", value);
}

/**
 * The padding a cell has, in px. A cell nobody has set padding on carries no data-pad and gets the
 * stylesheet's --cell-padding, so read what the browser applies rather than calling that 0: a
 * slider at 0 over a cell that visibly has padding cannot be dragged down to remove it.
 */
export function effectivePaddingPx(cell: HTMLElement): number {
  const set = getCellPadding(cell);
  if (set) return firstPx(set);
  return parseFloat(getComputedStyle(cell).paddingTop) || 0;
}

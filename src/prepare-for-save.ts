// Removes all transient, edit-time-only artifacts that the table editing UI
// injects into the document, leaving only the durable table model behind
// (div.table + div.cell with their data-* attributes and the inline styles the
// renderer writes).
//
// Host apps that persist document.body.innerHTML (e.g. Bloom) MUST call this
// before saving: the "+" add buttons, the row/column/table menu pills and their
// clusters, each pill's ProximityDiv wrapper, an open menu popup, the paint-format
// badge and the hover preview bars are all appended to document.body (not inside
// the table), so they would otherwise be captured in the saved HTML. The per-cell
// hint colors and selection classes are also edit-only and are cleared here.
//
// Anything appended outside the table must be tagged data-table-overlay at
// creation time; that attribute is the whole contract this function relies on.

// Legacy: older renderer versions wrote per-cell hint colors inline (boundary
// hints are pure CSS now). Keep stripping them so content saved by an old
// version comes out clean.
// Paint Format mode must be exited here (see below), but paint-format.ts sits
// in an import cycle with this module's callers (attach -> table-size-buttons
// -> paint-format), so importing it here would evaluate that module before its
// own top-level state exists. Instead paint-format registers its exit function
// at load time, the same indirection it uses for the overlay hider. A host that
// never loads paint-format has no mode to exit, so the no-op default is right.
let paintFormatExiter: () => void = () => {};
export function setPaintFormatExiter(fn: () => void): void {
  paintFormatExiter = fn;
}

// Border Brush mode is exited here for the same reasons and through the same
// indirection: its preview overlays, cursor <style> and body class are all
// stripped below, and a mode left running with none of them would still
// swallow every press on a cell and paint an edge.
let borderBrushExiter: () => void = () => {};
export function setBorderBrushExiter(fn: () => void): void {
  borderBrushExiter = fn;
}

const kHintColorProps = [
  "--hint-top-color",
  "--hint-right-color",
  "--hint-bottom-color",
  "--hint-left-color",
];

export function removeTableEditingArtifacts(root: ParentNode = document): void {
  // Leave Paint Format mode first. Its badge and <style> are tagged overlays
  // and its body class is stripped below, so without this the mode would keep
  // running with every visual cue gone: its capture-phase document listeners
  // would still swallow each click and stamp the copied formatting, with
  // nothing on screen to say the mode is on. The mode is module-global state,
  // so it is exited whatever `root` is.
  paintFormatExiter();
  borderBrushExiter();

  removeTableEditingMarkup(root);
}

/**
 * The markup part of removeTableEditingArtifacts: it rewrites `root`'s DOM and
 * changes no session state, so it is also safe to run on a detached clone. A
 * host that saves a copy of the document while the user goes on editing (Bloom
 * does, on every change) calls this on the copy instead: it must not end Paint
 * Format or Border Brush mode, which removeTableEditingArtifacts does.
 */
export function removeTableEditingMarkup(root: ParentNode): void {
  // Every piece of edit-time chrome outside the table is tagged
  // data-table-overlay at creation: the ProximityDiv wrappers appended to
  // <body> (which carry the "+" add buttons, the row/column/table menu pills
  // and the pill clusters), the open menu popup, the paint-format badge and
  // <style>, the hover preview bars and the pulse overlay. Removing a wrapper
  // takes its child with it; removing an already-detached child is a no-op.
  root.querySelectorAll("[data-table-overlay]").forEach((el) => el.remove());

  // Both click modes paint their cursor via a class on <body>. `root` may be
  // the document, the body itself, or a container above the table.
  const kModeClasses = ["bloom-paint-format", "bloom-border-brush"];
  root.querySelectorAll("body").forEach((b) => b.classList.remove(...kModeClasses));
  asElement(root)?.classList.remove(...kModeClasses);

  // Transient per-cell hint colors and selection classes left by the renderer
  // and the selection highlighter.
  selfAndDescendants(root, ".bloom-cell").forEach((cell) => {
    kHintColorProps.forEach((p) => cell.style.removeProperty(p));
    cell.classList.remove("cell--selected", "bloom-pulse-fill", "bloom-pulse-border");
  });

  // Anchor names the pill-positioning code minted for cells. They are only
  // meaningful within the session that minted them; saved copies collide with
  // the next session's names (its counter restarts), anchoring the pills to
  // the wrong cell.
  selfAndDescendants(root, "[data-btable-anchor-name]").forEach((el) => {
    el.style.removeProperty("anchor-name");
    delete el.dataset.btableAnchorName;
  });
  selfAndDescendants(root, ".bloom-table").forEach((table) => {
    table.classList.remove("table--selected", "bloom-pointer-near", "bloom-current-table");
  });
}

// The elements under `root` that match `selector`, and `root` itself if it does: a host may pass
// the table, or a cell, as the root.
function selfAndDescendants(root: ParentNode, selector: string): HTMLElement[] {
  const found = Array.from(root.querySelectorAll<HTMLElement>(selector));
  const rootElement = asElement(root);
  if (rootElement?.matches(selector)) found.unshift(rootElement as HTMLElement);
  return found;
}

// `root` as an Element, if it is one. By node type rather than instanceof, which is false for an
// element from another frame (a host may clean a page in an iframe from its parent's module).
function asElement(root: ParentNode): Element | undefined {
  return (root as Node).nodeType === Node.ELEMENT_NODE ? (root as Element) : undefined;
}

/**
 * The HTML of `table` as a save would write it: a copy with every edit-time
 * artifact stripped. Copy Table and Cut Table put this on the clipboard, so a
 * paste does not carry the source table's selection classes, its
 * bloom-current-table mark, or its pointer-proximity class into the document.
 *
 * The live table is never touched (the stripping runs on a clone), and neither
 * is any session state: unlike removeTableEditingArtifacts this does not leave
 * Paint Format mode.
 */
export function tableMarkupForClipboard(table: HTMLElement): string {
  // The clone goes inside a holder so that the holder's innerHTML is the
  // cleaned table's own HTML.
  const holder = table.ownerDocument.createElement("div");
  const copy = table.cloneNode(true) as HTMLElement;
  holder.appendChild(copy);
  removeTableEditingMarkup(holder);
  clipboardCopyAdjuster?.(copy);
  return holder.innerHTML;
}

let clipboardCopyAdjuster: ((copy: HTMLElement) => void) | undefined;

/**
 * Install the host's change to the copy of a table that Copy Table and Cut
 * Table put on the clipboard. It is called with that copy, after the editing
 * markup is gone and before it is written out, and may change it as it likes;
 * the live table is never passed. Pass undefined to remove it.
 *
 * Bloom uses it to mark the copy with the book it came from, so that a paste
 * into another book can bring along the pictures that the table's cells show.
 */
export function setClipboardCopyAdjuster(
  fn: ((copy: HTMLElement) => void) | undefined,
): void {
  clipboardCopyAdjuster = fn;
}

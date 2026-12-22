// Where the library's controls sit in the page's stacking order. They go on the
// body, so a host's own dialogs, menus and toolbars on the same page compete with
// them directly. A host sets `--btable-overlay-z-index` (on the root or the body)
// to put them below its own UI; unset, they sit above everything, as they always
// have. Highlight boxes go one below the buttons, so a button is never covered by
// a highlight of its own table.
export const kOverlayZIndex = "var(--btable-overlay-z-index, 2147483647)";
export const kOverlayHighlightZIndex = `calc(${kOverlayZIndex} - 1)`;

// A menu that the user opens from the table (the Row, Column, Table and Cell
// menus) is not a control: it stays above everything, since the user asked for it.
export const kMenuZIndex = "2147483647";

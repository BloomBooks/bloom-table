import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test";
import { createElement, useLayoutEffect } from "react";
import { attachTable } from "./attach";
import { tableHistoryManager } from "./history";
import {
  effectivePaddingPx,
  getCellMenuItems,
  isBorderBrushModeActive,
  paddingLabel,
  openCellMenu,
  refreshStructuralChrome,
  removeTable,
  resetTableSizeButtons,
} from "./table-size-buttons";
import { setStructuralChromeGate } from "./structural-chrome";
import {
  setCellMenuItemFilter,
  setCellMenuOpenHandler,
  setHostMenuSectionProvider,
  type HostMenuSectionScope,
} from "./cell-menu-host";
import {
  addRow,
  applyCellSettings,
  setHostCellSettings,
  snapshotCellSettings,
} from "./structure";
import { getCurrentContentTypeId } from "./cell-contents";
import { kShrinkLimits } from "./table-model";
import { withClipboardStub } from "./test-support/clipboard-stub";
import { setClipboardCopyAdjuster } from "./prepare-for-save";
import type { CellMenuChoice, CellMenuCommand } from "./cell-menu-model";

// happy-dom gives every element a zero rect, so the overlay code needs the
// geometry stubbed. Lay a 2x2 table out as four 50px cells filling the box
// [100,100]..[200,200]: row 0 ends at y=150, the TABLE ends at y=200, which is
// what distinguishes "preview at the selected row" from "preview at the table's
// far edge".
function stubGrid(table: HTMLElement, ox = 100, oy = 100, size = 50) {
  const cells = Array.from(table.children).filter(
    (c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("bloom-cell"),
  );
  cells.forEach((cell, i) => {
    const left = ox + (i % 2) * size;
    const top = oy + Math.floor(i / 2) * size;
    cell.getBoundingClientRect = () =>
      ({
        left,
        top,
        right: left + size,
        bottom: top + size,
        width: size,
        height: size,
        x: left,
        y: top,
      }) as DOMRect;
  });
  return cells;
}

function makeTable(id = "t"): { table: HTMLElement; cells: HTMLElement[] } {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = `
    <div class="bloom-table" id="${id}" data-column-widths="hug,hug" data-row-heights="hug,hug">
      <div class="bloom-cell"><div contenteditable="true">r0c0</div></div>
      <div class="bloom-cell"><div contenteditable="true">r0c1</div></div>
      <div class="bloom-cell"><div contenteditable="true">r1c0</div></div>
      <div class="bloom-cell"><div contenteditable="true">r1c1</div></div>
    </div>`;
  const table = wrapper.firstElementChild as HTMLElement;
  document.body.appendChild(table);
  attachTable(table);
  return { table, cells: stubGrid(table) };
}

const focusCell = (cell: HTMLElement) =>
  (cell.querySelector("[contenteditable]") as HTMLElement).dispatchEvent(
    new FocusEvent("focusin", { bubbles: true }),
  );

const tablePills = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-btable-menu-pill="table"]'));

const tablePillsVisible = () => tablePills().some((p) => p.style.display !== "none");

const rowAddButton = () =>
  document.querySelector<HTMLElement>('button[aria-label="Add row at the bottom edge"]');

const addPreview = () =>
  document.querySelector<HTMLElement>('[data-table-overlay="add-preview"]');

beforeEach(() => {
  tableHistoryManager.reset();
  document.body.innerHTML = "";
  resetTableSizeButtons();
  (globalThis as any).__realRaf = globalThis.requestAnimationFrame;
  (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  };
});

afterEach(() => {
  (globalThis as any).requestAnimationFrame = (globalThis as any).__realRaf;
});

describe("resetTableSizeButtons tears down what ensureTableSizeButtons built", () => {
  it("leaves no orphaned overlay elements behind after reset + re-attach", () => {
    const { table, cells } = makeTable("a");
    focusCell(cells[0]);
    expect(tablePills().length).toBe(1);

    // Reset WITHOUT wiping the body (a host re-attach), then attach again.
    table.remove();
    resetTableSizeButtons();
    const second = makeTable("b");
    focusCell(second.cells[0]);

    // Exactly one of each affordance: the first set's ProximityDiv wrappers
    // were destroyed rather than abandoned in the document.
    expect(tablePills().length).toBe(1);
    expect(
      document.querySelectorAll('[data-btable-menu-pill="row"]').length,
    ).toBe(1);
    expect(
      document.querySelectorAll('button[aria-label="Add row at the bottom edge"]').length,
    ).toBe(1);
  });

  it("removes the document listeners, so a focusin after reset raises nothing", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    expect(tablePillsVisible()).toBe(true);

    resetTableSizeButtons();
    focusCell(cells[1]);
    expect(tablePillsVisible()).toBe(false);
  });

  it("drops the cached preview divs, so the previews still render after a body swap", () => {
    const first = makeTable("a");
    focusCell(first.cells[0]);
    rowAddButton()!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(addPreview()).not.toBe(null);

    // The host replaces the page content wholesale, detaching the cached div.
    document.body.innerHTML = "";
    resetTableSizeButtons();
    const second = makeTable("b");
    focusCell(second.cells[0]);
    rowAddButton()!.dispatchEvent(new MouseEvent("mouseenter"));

    const preview = addPreview();
    expect(preview).not.toBe(null);
    expect(document.body.contains(preview!)).toBe(true);
    expect(preview!.style.display).toBe("block");
  });
});

describe("overlay repositioning", () => {
  it("does not adopt an arbitrary table when a scroll happens with none active", () => {
    makeTable();
    // No focus, no mouse near the table: a scroll must not reveal anything.
    window.dispatchEvent(new Event("scroll"));
    expect(tablePillsVisible()).toBe(false);
  });

  it("repositions on a scroll of an inner scroll container", () => {
    const scroller = document.createElement("div");
    document.body.appendChild(scroller);
    const { table, cells } = makeTable();
    scroller.appendChild(table);
    focusCell(cells[0]);

    const pill = tablePills()[0].parentElement as HTMLElement;
    const before = pill.style.top;

    // The container scrolls: the cells move up 40px. `scroll` does not bubble,
    // so only a capture-phase listener hears this.
    stubGrid(table, 100, 60);
    scroller.dispatchEvent(new Event("scroll"));

    expect(pill.style.top).not.toBe(before);
  });
});

const menuPopup = () => document.querySelector<HTMLElement>("[data-btable-menu]");

// A row of any of the menus. The row, column and table sections build DOM buttons;
// the Cell section's rows come from the CellMenuItems React component, which renders
// MUI menu items, so this matches on the label rather than on the element.
const menuItem = (label: string) =>
  menuPopup()?.querySelector<HTMLElement>(`[aria-label="${label}"]`) ?? null;

const click = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

const pill = (kind: string) =>
  document.querySelector<HTMLElement>(`[data-btable-menu-pill="${kind}"]`)!;

const cellTexts = (table: HTMLElement) =>
  Array.from(table.querySelectorAll(".bloom-cell")).map((c) => c.textContent?.trim());

describe("the perimeter '+' buttons", () => {
  it("appends a row at the table's bottom edge, undoably", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]); // selection in row 0; the append still lands at the end

    rowAddButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(table.querySelectorAll(".bloom-cell").length).toBe(6);
    expect((table.getAttribute("data-row-heights") || "").split(",").length).toBe(3);
    // The new row went below the existing rows, not below the selected one.
    expect(cellTexts(table).slice(0, 4)).toEqual(["r0c0", "r0c1", "r1c0", "r1c1"]);

    expect(tableHistoryManager.undoLast()).toBe(true);
    expect(table.querySelectorAll(".bloom-cell").length).toBe(4);
  });

  it("appends a column at the table's right edge, undoably", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);

    document
      .querySelector<HTMLElement>('button[aria-label="Add column at the right edge"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(table.querySelectorAll(".bloom-cell").length).toBe(6);
    expect((table.getAttribute("data-column-widths") || "").split(",").length).toBe(3);

    expect(tableHistoryManager.undoLast()).toBe(true);
    expect((table.getAttribute("data-column-widths") || "").split(",").length).toBe(2);
  });
});

describe("pill menus", () => {
  it("opens on a pill click, toggles closed on a second click", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);

    click(pill("row"));
    expect(menuPopup()).not.toBe(null);

    click(pill("row"));
    expect(menuPopup()).toBe(null);
  });

  it("closes on Escape and on a mousedown outside the popup", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);

    click(pill("row"));
    expect(menuPopup()).not.toBe(null);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menuPopup()).toBe(null);

    click(pill("row"));
    expect(menuPopup()).not.toBe(null);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(menuPopup()).toBe(null);
  });

  it("Delete Row removes the selected cell's row and closes the menu", () => {
    const { table, cells } = makeTable();
    focusCell(cells[2]); // row 1

    click(pill("row"));
    click(menuItem("Delete Row")!);

    expect(menuPopup()).toBe(null);
    expect(cellTexts(table)).toEqual(["r0c0", "r0c1"]);
    expect((table.getAttribute("data-row-heights") || "").split(",").length).toBe(1);

    expect(tableHistoryManager.undoLast()).toBe(true);
    expect(table.querySelectorAll(".bloom-cell").length).toBe(4);
  });

  it("hovering Delete Row previews the doomed row's exact box", () => {
    const { cells } = makeTable();
    focusCell(cells[2]); // row 1 occupies [100,150]..[200,200]

    click(pill("row"));
    menuItem("Delete Row")!.dispatchEvent(new MouseEvent("mouseenter"));

    const preview = document.querySelector<HTMLElement>(
      '[data-table-overlay="delete-preview"]',
    )!;
    expect(preview.style.display).toBe("block");
    expect(preview.style.left).toBe("100px");
    expect(preview.style.top).toBe("150px");
    expect(preview.style.width).toBe("100px");
    expect(preview.style.height).toBe("50px");

    menuItem("Delete Row")!.dispatchEvent(new MouseEvent("mouseleave"));
    expect(preview.style.display).toBe("none");
  });

  it("Delete Column removes the selected cell's column", () => {
    const { table, cells } = makeTable();
    focusCell(cells[1]); // column 1

    click(pill("column"));
    click(menuItem("Delete Column")!);

    expect(cellTexts(table)).toEqual(["r0c0", "r1c0"]);
    expect((table.getAttribute("data-column-widths") || "").split(",").length).toBe(1);
  });

  it("Fixed keeps a column and a row at the size they are drawn", () => {
    // Every cell is drawn 50px by 50px. Making a "hug" column or row fixed must
    // not change what is seen: the column stores 50px, and the row the same in
    // mm, rounded up (13.229mm) so the row is never shorter than its content.
    const { table, cells } = makeTable();
    focusCell(cells[3]); // row 1, column 1

    click(pill("column"));
    click(menuItem("Drag to size")!);
    expect(table.getAttribute("data-column-widths")).toBe("hug,50px");

    click(pill("row"));
    click(menuItem("Drag to size")!);
    expect(table.getAttribute("data-row-heights")).toBe("hug,13.23mm");
  });

  it("Drag to size shows its icon until the row has a fixed size, then the size", () => {
    const { cells } = makeTable();
    focusCell(cells[3]); // row 1
    click(pill("row"));
    const button = menuItem("Drag to size")!;
    // Before: the row is "hug", so the button shows the drag icon and no measurement.
    expect(button.querySelector("svg, span > span")).not.toBe(null);
    expect(button.textContent).toBe("Drag to size");

    click(button);
    // After: the icon is gone and the measurement sits above the name.
    expect(button.querySelector("svg, span > span")).toBe(null);
    expect(button.textContent).toBe("13.2mmDrag to size");
  });

  it("Fixed leaves a column that is already fixed at its size", () => {
    const { table, cells } = makeTable();
    table.setAttribute("data-column-widths", "hug,30mm");
    focusCell(cells[1]); // column 1

    click(pill("column"));
    click(menuItem("Drag to size")!);
    expect(table.getAttribute("data-column-widths")).toBe("hug,30mm");
  });

  it("Add Row Below inserts relative to the selected cell, not at the table edge", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]); // row 0

    click(pill("row"));
    click(menuItem("Add Row Below")!);

    // Three rows now, with the blank row between the two original ones.
    expect((table.getAttribute("data-row-heights") || "").split(",").length).toBe(3);
    const texts = cellTexts(table);
    expect(texts.slice(0, 2)).toEqual(["r0c0", "r0c1"]);
    expect(texts.slice(4)).toEqual(["r1c0", "r1c1"]);
  });

  it("Delete Table removes the whole table from the document", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);

    click(pill("table"));
    click(menuItem("Delete Table")!);

    expect(document.body.contains(table)).toBe(false);
    expect(menuPopup()).toBe(null);
  });

  it("the Table menu's experimental Shrink choice sets the table's data-shrink-limit and renders it", () => {
    const { table, cells } = makeTable();
    table.setAttribute("data-column-widths", "fill,hug");
    focusCell(cells[0]);
    click(pill("table"));
    const choice = (limit: string) =>
      menuPopup()!.querySelector<HTMLButtonElement>(`[data-shrink-limit-choice="${limit}"]`)!;
    const pressed = () =>
      kShrinkLimits.filter(
        (limit) => choice(limit).getAttribute("aria-pressed") === "true",
      );
    expect(pressed()).toEqual(["content"]);

    click(choice("even-share"));
    expect(table.getAttribute("data-shrink-limit")).toBe("even-share");
    expect(table.style.gridTemplateColumns).toContain("fit-content(calc(100% / 2))");
    expect(pressed()).toEqual(["even-share"]);

    click(choice("content"));
    expect(table.hasAttribute("data-shrink-limit")).toBe(false);
    expect(table.style.gridTemplateColumns).not.toContain("fit-content");
    expect(pressed()).toEqual(["content"]);

    // Each choice is one undo step, which restores the previous choice and its layout.
    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(table.getAttribute("data-shrink-limit")).toBe("even-share");
    expect(table.style.gridTemplateColumns).toContain("fit-content(calc(100% / 2))");
    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(table.hasAttribute("data-shrink-limit")).toBe(false);
  });
});

describe("the cell context menu", () => {
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );

  it("merges the cell rightward, then Split restores it", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);

    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    expect(menuPopup()).not.toBe(null);
    click(menuItem("Merge with cell to the right")!);

    expect(cells[0].getAttribute("data-span-x")).toBe("2");
    expect(cells[1].classList.contains("bloom-skip")).toBe(true);

    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    click(menuItem("Split")!);

    expect(cells[0].getAttribute("data-span-x") ?? "1").toBe("1");
    expect(cells[1].classList.contains("bloom-skip")).toBe(false);
    expect(document.body.contains(table)).toBe(true);
  });

  it("sets a cell's vertical alignment from the Format section", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);

    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    const popup = menuPopup()!;
    // The vertical toggles share the Alignment row; there is no row of their own.
    expect(popup.textContent).not.toContain("Vertical alignment");
    const row = popup.querySelector<HTMLElement>('[data-valign="bottom"]')!.parentElement!;
    expect(row.querySelector('[data-align="start"]')).not.toBe(null);

    click(popup.querySelector<HTMLElement>('[data-valign="bottom"]')!);

    expect(cells[0].getAttribute("data-valign")).toBe("bottom");
    expect(cells[0].style.alignItems).toBe("flex-end");

    // Undo restores the table's markup, so the cell has to be looked up again.
    tableHistoryManager.undo(table);
    expect(table.querySelector(".bloom-cell")!.getAttribute("data-valign")).toBe(null);
  });

  it("merges the cell downward, then Split restores it", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);

    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    expect(menuPopup()).not.toBe(null);
    click(menuItem("Merge with cell below")!);

    expect(cells[0].getAttribute("data-span-y")).toBe("2");
    expect(cells[2].classList.contains("bloom-skip")).toBe(true);

    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    click(menuItem("Split")!);

    expect(cells[0].getAttribute("data-span-y") ?? "1").toBe("1");
    expect(cells[2].classList.contains("bloom-skip")).toBe(false);
    expect(document.body.contains(table)).toBe(true);
  });

  it("offers Merge with cell below greyed out in the last row", () => {
    const { cells } = makeTable();
    focusCell(cells[2]);

    rightClick(cells[2].querySelector("[contenteditable]") as HTMLElement);
    const item = menuItem("Merge with cell below")!;
    expect(item).not.toBe(null);
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("greys out a merge that would swallow a cell that already spans", () => {
    const { cells } = makeTable();
    // Row 1 becomes one wide cell: r1c0 spans right over r1c1.
    focusCell(cells[2]);
    rightClick(cells[2].querySelector("[contenteditable]") as HTMLElement);
    click(menuItem("Merge with cell to the right")!);
    expect(cells[2].getAttribute("data-span-x")).toBe("2");

    // r0c0 growing down would cover r1c0, whose own span still claims r1c1.
    focusCell(cells[0]);
    rightClick(cells[0].querySelector("[contenteditable]") as HTMLElement);
    expect(menuItem("Merge with cell below")!.getAttribute("aria-disabled")).toBe("true");
    // Growing right over a plain 1x1 cell is still fine.
    expect(menuItem("Merge with cell to the right")!.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("merges the cell that was right-clicked, not the one that is selected", () => {
    const { cells } = makeTable();
    focusCell(cells[0]); // cell r0c0 is the selected cell
    expect(cells[0].classList.contains("cell--selected")).toBe(true);

    // Right-click a DIFFERENT cell. A right-click does not move the selection
    // (only the primary button does), so the two differ while the menu is open.
    rightClick(cells[2]);
    click(menuItem("Merge with cell to the right")!);

    expect(cells[2].getAttribute("data-span-x")).toBe("2");
    expect(cells[3].classList.contains("bloom-skip")).toBe(true);
    // The selected cell is untouched.
    expect(cells[0].getAttribute("data-span-x") ?? "1").toBe("1");
  });
});

describe("the '+' hover preview matches where the button actually inserts", () => {
  it("draws the row bar at the table's bottom edge, not the selected row's", () => {
    const { cells } = makeTable();
    focusCell(cells[0]); // row 0 selected; its bottom is y=150
    rowAddButton()!.dispatchEvent(new MouseEvent("mouseenter"));

    const preview = addPreview()!;
    // Table bottom is y=200; the 10px bar straddles it.
    expect(preview.style.top).toBe("195px");
    // ...and it spans the full table width, not one row's cells.
    expect(preview.style.width).toBe("100px");
  });

  it("does not throw when the selected cell belongs to a different table", () => {
    const first = makeTable("a");
    focusCell(first.cells[0]);
    // A second table becomes the active one while table "a" keeps the selection.
    const second = makeTable("b");
    stubGrid(second.table, 400, 100);
    document.dispatchEvent(
      new MouseEvent("mousemove", { clientX: 425, clientY: 125, bubbles: true }),
    );

    expect(() => rowAddButton()!.dispatchEvent(new MouseEvent("mouseenter"))).not.toThrow();
    // The bar is measured against the active table, not the selected cell's.
    expect(addPreview()!.style.left).toBe("400px");
  });
});

describe("Delete Table is one undoable operation", () => {
  // A 1x2 outer table whose first cell hosts a 1x2 table.
  function makeNested(): { outer: HTMLElement; nested: HTMLElement } {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <div class="bloom-table" id="outer" data-column-widths="hug,hug" data-row-heights="hug">
        <div class="bloom-cell" data-content-type="table">
          <div class="bloom-table" id="nested" data-column-widths="hug,hug" data-row-heights="hug">
            <div class="bloom-cell" data-content-type="text"><div contenteditable="true">n1</div></div>
            <div class="bloom-cell" data-content-type="text"><div contenteditable="true">n2</div></div>
          </div>
        </div>
        <div class="bloom-cell" data-content-type="text"><div contenteditable="true">outer</div></div>
      </div>`;
    const outer = wrapper.firstElementChild as HTMLElement;
    document.body.appendChild(outer);
    attachTable(outer);
    const nested = outer.querySelector<HTMLElement>("#nested")!;
    attachTable(nested);
    stubGrid(outer);
    stubGrid(nested);
    return { outer, nested };
  }

  it("turns a deleted nested table's host cell into a text cell, and undo brings both back", () => {
    const { outer, nested } = makeNested();
    const host = outer.children[0] as HTMLElement;

    removeTable(nested);

    // The nested table is gone and its host cell holds ordinary text again.
    expect(outer.querySelector("#nested")).toBe(null);
    expect(host.dataset.contentType).toBe("text");
    expect(host.querySelector("[contenteditable]")).not.toBe(null);
    expect(host.hasAttribute("tabindex")).toBe(false);

    // ONE undo restores the table AND the host cell's content type.
    expect(tableHistoryManager.undoLast()).toBe(true);
    const restored = outer.querySelector<HTMLElement>("#nested");
    expect(restored).not.toBe(null);
    expect((outer.children[0] as HTMLElement).dataset.contentType).toBe("table");
    expect(Array.from(restored!.querySelectorAll(".bloom-cell")).map((c) => c.textContent?.trim())).toEqual(
      ["n1", "n2"],
    );
  });

  it("takes a top-level table out of the document, and undo puts it back where it was", () => {
    const { outer } = makeNested();
    const previousSibling = outer.previousSibling;
    const nextSibling = outer.nextSibling;

    removeTable(outer);
    expect(document.body.contains(outer)).toBe(false);

    expect(tableHistoryManager.undoLast()).toBe(true);
    expect(document.body.contains(outer)).toBe(true);
    // Back in its old position, between the very nodes it sat between.
    expect(outer.previousSibling).toBe(previousSibling);
    expect(outer.nextSibling).toBe(nextSibling);
    expect(outer.querySelector("#nested")).not.toBe(null);

    // And redo takes it out again.
    expect(tableHistoryManager.redoLast()).toBe(true);
    expect(document.body.contains(outer)).toBe(false);
  });
});

describe("Copy Table and Cut Table put the SAVE form on the clipboard", () => {
  // The clipboard text of the table menu's Copy Table command.
  function copyTableText(table: HTMLElement): string {
    const written = withClipboardStub(() => {
      click(pill("table"));
      click(menuItem("Copy Table")!);
    });
    void table;
    return written[written.length - 1] ?? "";
  }

  it("carries none of the edit-time classes of a selected, current, pointer-near table", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);
    // The three classes the editing chrome writes on the live element, plus the
    // per-cell selection class focus already put on cells[0].
    table.classList.add("table--selected", "bloom-pointer-near", "bloom-current-table");
    cells[0].classList.add("cell--selected");

    const text = copyTableText(table);

    expect(text).toContain("bloom-table");
    expect(text).not.toContain("table--selected");
    expect(text).not.toContain("bloom-pointer-near");
    expect(text).not.toContain("bloom-current-table");
    expect(text).not.toContain("cell--selected");
    expect(text).not.toContain("data-table-overlay");
    expect(text).not.toContain("anchor-name");

    // The live table keeps every one of them: the stripping ran on a copy.
    expect(table.classList.contains("table--selected")).toBe(true);
    expect(table.classList.contains("bloom-pointer-near")).toBe(true);
    expect(table.classList.contains("bloom-current-table")).toBe(true);
    expect(cells[0].classList.contains("cell--selected")).toBe(true);
  });

  // Every text the table menu's Cut Table command wrote.
  function cutTable(): string[] {
    return withClipboardStub(() => {
      click(pill("table"));
      click(menuItem("Cut Table")!);
    });
  }

  afterEach(() => setClipboardCopyAdjuster(undefined));

  it("Cut Table keeps the table when the host's clipboard copy adjuster throws", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);
    setClipboardCopyAdjuster(() => {
      throw new Error("host failed");
    });
    expect(cutTable()).toEqual([]);
    expect(document.body.contains(table)).toBe(true);
  });

  it("Cut Table removes the table once its copy is on the clipboard", () => {
    const { table, cells } = makeTable();
    focusCell(cells[0]);
    expect(cutTable()).toHaveLength(1);
    expect(document.body.contains(table)).toBe(false);
  });
});

describe("Delete Row and Delete Column on a table with one line", () => {
  // A table of one row and one column, so both commands would remove the last
  // line. structure.ts asserts against that, and the assert is swallowed, so
  // the menu item has to say so instead.
  function makeOneCellTable(): { table: HTMLElement; cell: HTMLElement } {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <div class="bloom-table" id="one" data-column-widths="hug" data-row-heights="hug">
        <div class="bloom-cell"><div contenteditable="true">only</div></div>
      </div>`;
    const table = wrapper.firstElementChild as HTMLElement;
    document.body.appendChild(table);
    attachTable(table);
    const cell = table.querySelector<HTMLElement>(".bloom-cell")!;
    cell.getBoundingClientRect = () =>
      ({ left: 100, top: 100, right: 150, bottom: 150, width: 50, height: 50, x: 100, y: 100 }) as DOMRect;
    return { table, cell };
  }

  it("renders Delete Row disabled on a one-row table", () => {
    const { cell } = makeOneCellTable();
    focusCell(cell);

    click(pill("row"));
    const item = menuItem("Delete Row")!;

    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("renders Delete Column disabled on a one-column table", () => {
    const { cell } = makeOneCellTable();
    focusCell(cell);

    click(pill("column"));
    const item = menuItem("Delete Column")!;

    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("leaves both enabled on a 2x2 table", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);

    click(pill("row"));
    expect((menuItem("Delete Row") as HTMLButtonElement).disabled).toBe(false);
    click(pill("column"));
    expect((menuItem("Delete Column") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the host's structural chrome gate", () => {
  const cluster = (kind: string) =>
    document.querySelector<HTMLElement>(`[data-overlay-cluster="${kind}"]`)!;

  const columnAddButton = () =>
    document.querySelector<HTMLElement>('button[aria-label="Add column at the right edge"]');

  // Everything the gate is allowed to withhold, in one list, so a test can say
  // "all of it" and "none of it" without naming the pieces twice.
  const structuralChrome = () => [
    cluster("row"),
    cluster("column"),
    tablePills()[0],
    rowAddButton()!,
    columnAddButton()!,
  ];

  const visible = () => structuralChrome().filter((el) => el.style.display !== "none").length;

  afterEach(() => setStructuralChromeGate(undefined));

  it("shows all of it when no gate is installed", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);

    expect(visible()).toBe(structuralChrome().length);
  });

  it("withholds all of it from a table the gate refuses", () => {
    const { table, cells } = makeTable();
    setStructuralChromeGate((t) => !t.hasAttribute("data-fixed-shape"));
    table.setAttribute("data-fixed-shape", "");
    focusCell(cells[0]);

    expect(visible()).toBe(0);
  });

  it("still marks the refused table as the one the pointer is near, so its cell selection shows", () => {
    const { table, cells } = makeTable();
    setStructuralChromeGate(() => false);
    focusCell(cells[0]);

    // Sanity check that the chrome really is gone, so the class below is not
    // just the "nothing happened at all" case.
    expect(visible()).toBe(0);
    expect(table.classList.contains("bloom-pointer-near")).toBe(true);
  });

  it("keeps the chrome away across a reposition, which re-decides visibility", () => {
    const { table, cells } = makeTable();
    setStructuralChromeGate(() => false);
    focusCell(cells[0]);
    expect(visible()).toBe(0);

    stubGrid(table, 100, 60);
    window.dispatchEvent(new Event("scroll"));

    expect(visible()).toBe(0);
  });

  it("shows the chrome when the host's answer turns to yes while the pointer is on the table", () => {
    const { cells } = makeTable();
    let allowed = false;
    setStructuralChromeGate(() => allowed);
    focusCell(cells[0]);
    expect(visible()).toBe(0);

    allowed = true;
    refreshStructuralChrome();

    expect(visible()).toBe(structuralChrome().length);
  });

  it("asks per table, so a plain table beside a refused one keeps its chrome", () => {
    const calendarish = makeTable("fixed");
    calendarish.table.setAttribute("data-fixed-shape", "");
    const plain = makeTable("plain");
    setStructuralChromeGate((t) => !t.hasAttribute("data-fixed-shape"));

    focusCell(calendarish.cells[0]);
    expect(visible()).toBe(0);

    focusCell(plain.cells[0]);
    expect(visible()).toBe(structuralChrome().length);
  });

  it("leaves the Cell menu alone: a right-click on a refused table still opens it", () => {
    const { table, cells } = makeTable();
    setStructuralChromeGate(() => false);
    table.setAttribute("data-fixed-shape", "");
    focusCell(cells[0]);

    cells[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: 120 }));

    expect(menuPopup()).not.toBe(null);
    expect(menuPopup()!.getAttribute("data-btable-menu")).toBe("cell");
  });
});

describe("the host's Cell menu item filter", () => {
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );

  // The Content Type row's buttons carry the type id; the other parts are named
  // by their header or their command.
  const contentTypeIds = () =>
    Array.from(menuPopup()?.querySelectorAll<HTMLElement>("[data-ct-id]") ?? []).map(
      (b) => b.dataset.ctId,
    );
  const menuText = () => (menuPopup()?.textContent || "").replace(/\s+/g, " ").trim();

  const openCellMenuOn = (cell: HTMLElement) => {
    focusCell(cell);
    rightClick(cell);
    // Sanity check: every assertion below reads this popup.
    expect(menuPopup()).not.toBe(null);
  };

  // What Bloom's calendar grid keeps: the Content Type row, with two types.
  const kCalendarItems = ["contentType", "contentType:text", "contentType:image"];

  afterEach(() => setCellMenuItemFilter(undefined));

  it("offers the whole menu when no filter is installed", () => {
    const { cells } = makeTable();
    openCellMenuOn(cells[0]);

    expect(contentTypeIds().length).toBeGreaterThan(2);
    expect(menuText()).toContain("Format");
    expect(menuItem("Paint format")).not.toBe(null);
    expect(menuItem("Merge with cell to the right")).not.toBe(null);
    expect(menuItem("Merge with cell below")).not.toBe(null);
    expect(menuItem("Split")).not.toBe(null);
  });

  it("reduces the menu to the Content Type row for a table the filter names", () => {
    const { table, cells } = makeTable();
    table.setAttribute("data-fixed-shape", "");
    setCellMenuItemFilter((itemId, _cell, t) =>
      t?.hasAttribute("data-fixed-shape") ? kCalendarItems.includes(itemId) : true,
    );

    openCellMenuOn(cells[0]);

    expect(contentTypeIds()).toEqual(["text", "image"]);
    // A refused section takes its header and its divider with it.
    expect(menuText()).not.toContain("Format");
    expect(menuItem("Paint format")).toBe(null);
    expect(menuItem("Merge with cell to the right")).toBe(null);
    expect(menuItem("Merge with cell below")).toBe(null);
    expect(menuItem("Split")).toBe(null);
  });

  it("asks per table, so a plain table beside a reduced one keeps the whole menu", () => {
    const reduced = makeTable("fixed");
    reduced.table.setAttribute("data-fixed-shape", "");
    const plain = makeTable("plain");
    setCellMenuItemFilter((itemId, _cell, t) =>
      t?.hasAttribute("data-fixed-shape") ? kCalendarItems.includes(itemId) : true,
    );

    openCellMenuOn(reduced.cells[0]);
    expect(menuItem("Merge with cell to the right")).toBe(null);
    expect(menuItem("Merge with cell below")).toBe(null);

    openCellMenuOn(plain.cells[0]);
    expect(menuItem("Merge with cell to the right")).not.toBe(null);
    expect(menuItem("Merge with cell below")).not.toBe(null);
    expect(menuText()).toContain("Format");
  });

  it("refuses one item at a time, leaving its neighbours in place", () => {
    const { cells } = makeTable();
    setCellMenuItemFilter((itemId) => itemId !== "split" && itemId !== "contentType:image");

    openCellMenuOn(cells[0]);

    expect(contentTypeIds()).not.toContain("image");
    expect(contentTypeIds()).toContain("text");
    expect(menuItem("Split")).toBe(null);
    expect(menuItem("Merge with cell to the right")).not.toBe(null);
    expect(menuItem("Merge with cell below")).not.toBe(null);
    expect(menuText()).toContain("Format");
  });

  it("asks about the cell the menu acts on, so one cell can offer less than its neighbour", () => {
    const { cells } = makeTable();
    cells[1].setAttribute("data-locked", "");
    setCellMenuItemFilter((itemId, cell) =>
      cell?.hasAttribute("data-locked") ? kCalendarItems.includes(itemId) : true,
    );

    openCellMenuOn(cells[0]);
    expect(menuItem("Split")).not.toBe(null);

    openCellMenuOn(cells[1]);
    expect(menuItem("Split")).toBe(null);
  });

  it("gives the same reduced menu to openCellMenu, which is the host's toolbar route", () => {
    const { table, cells } = makeTable();
    table.setAttribute("data-fixed-shape", "");
    setCellMenuItemFilter((itemId) => kCalendarItems.includes(itemId));

    expect(openCellMenu(cells[0], { x: 400, y: 30 })).toBe(true);

    expect(menuPopup()).not.toBe(null);
    expect(menuPopup()!.getAttribute("data-btable-menu")).toBe("cell");
    expect(contentTypeIds()).toEqual(["text", "image"]);
    expect(menuItem("Split")).toBe(null);
  });
});

describe("the Cell menu as data", () => {
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );
  // What the popup shows, in its own terms: the Content Type buttons by type id,
  // and the command rows by their label.
  const popupContentTypeIds = () =>
    Array.from(menuPopup()?.querySelectorAll<HTMLElement>("[data-ct-id]") ?? []).map(
      (b) => b.dataset.ctId,
    );
  const popupCommandLabels = () =>
    Array.from(menuPopup()?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []).map((b) =>
      b.getAttribute("aria-label"),
    );

  // Pick one item out of the model, failing the test where it is missing rather
  // than several lines later.
  const choiceOf = (cell: HTMLElement): CellMenuChoice => {
    const item = getCellMenuItems(cell).find((i) => i.kind === "choice");
    if (item?.kind !== "choice") throw new Error("the model offers no choice row");
    return item;
  };
  const commandOf = (cell: HTMLElement, id: string): CellMenuCommand => {
    const item = getCellMenuItems(cell).find((i) => i.kind === "command" && i.id === id);
    if (item?.kind !== "command") throw new Error(`the model offers no ${id} command`);
    return item;
  };

  afterEach(() => {
    setCellMenuItemFilter(undefined);
    setCellMenuOpenHandler(undefined);
  });

  it("offers the same things the popup shows", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    rightClick(cells[0]);
    // Sanity check: there is a popup to compare against.
    expect(menuPopup()).not.toBe(null);

    const items = getCellMenuItems(cells[0]);

    expect(choiceOf(cells[0]).options.map((o) => o.id)).toEqual(popupContentTypeIds());
    expect(items.filter((i) => i.kind === "command").map((i) => i.label)).toEqual(
      popupCommandLabels(),
    );
    // The Format rows stay the popup's own, so the model says only that the
    // section belongs here.
    expect(items.some((i) => i.kind === "formatControls")).toBe(true);
  });

  it("says which content type the cell is on, and its options change it", () => {
    const { cells } = makeTable();
    const cell = cells[0];
    // Sanity check: a fresh cell holds text, so a later "image" is a real change.
    expect(getCurrentContentTypeId(cell)).toBe("text");
    const options = choiceOf(cell).options;
    expect(options.find((o) => o.chosen)?.id).toBe("text");

    options.find((o) => o.id === "image")!.choose();

    expect(getCurrentContentTypeId(cell)).toBe("image");
    expect(choiceOf(cell).options.find((o) => o.chosen)?.id).toBe("image");
  });

  it("carries the icon and the toggle-row presentation the popup draws", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    rightClick(cells[0]);
    const choice = choiceOf(cells[0]);

    expect(choice.presentation).toBe("iconToggleRow");
    // A host that draws its own row needs an icon for every option, or its row
    // falls back to words and stops looking like this one.
    expect(choice.options.every((o) => !!o.icon)).toBe(true);
    // Sanity check: the popup's own buttons are drawn from those same icons, so
    // an option with an icon shows one rather than an empty button.
    const buttons = Array.from(menuPopup()!.querySelectorAll<HTMLElement>("[data-ct-id]"));
    expect(buttons.length).toBe(choice.options.length);
    expect(buttons.every((b) => b.childElementCount > 0 || !!b.innerHTML)).toBe(true);
  });

  it("is filtered by the same host filter the popup obeys", () => {
    const { table, cells } = makeTable();
    table.setAttribute("data-fixed-shape", "");
    setCellMenuItemFilter((itemId, _cell, t) =>
      t?.hasAttribute("data-fixed-shape")
        ? ["contentType", "contentType:text", "contentType:image"].includes(itemId)
        : true,
    );

    const items = getCellMenuItems(cells[0]);

    expect(items.map((i) => i.kind)).toEqual(["choice"]);
    expect(choiceOf(cells[0]).options.map((o) => o.id)).toEqual(["text", "image"]);
  });

  it("acts on the cell it was asked about, not on the selected one", () => {
    const { cells } = makeTable();
    // Selecting one cell and asking about another is the host's case: it renders
    // the menu itself, so nothing has put the popup's target cell in place.
    focusCell(cells[0]);
    const merge = commandOf(cells[2], "merge");
    // Sanity check: neither cell spans anything yet.
    expect(cells[0].getAttribute("data-span-x")).toBe(null);
    expect(cells[2].getAttribute("data-span-x")).toBe(null);

    merge.invoke();

    expect(cells[2].getAttribute("data-span-x")).toBe("2");
    expect(cells[0].getAttribute("data-span-x")).toBe(null);
  });

  it("disables a command that cannot act here", () => {
    const { cells } = makeTable();

    // Nothing is spanned, so Split has nothing to reduce, but Merge can still
    // take the cell to the right.
    expect(commandOf(cells[0], "split").enabled).toBe(false);
    expect(commandOf(cells[0], "merge").enabled).toBe(true);
  });

  it("disables merging down in the last row, and enables it above", () => {
    const { cells } = makeTable();

    expect(commandOf(cells[0], "mergeDown").enabled).toBe(true);
    expect(commandOf(cells[2], "mergeDown").enabled).toBe(false);
  });

  it("merges down, and then Split reduces the vertical span", () => {
    const { cells } = makeTable();

    commandOf(cells[0], "mergeDown").invoke();

    expect(cells[0].getAttribute("data-span-y")).toBe("2");
    expect(cells[2].classList.contains("bloom-skip")).toBe(true);
    expect(commandOf(cells[0], "split").enabled).toBe(true);

    commandOf(cells[0], "split").invoke();

    expect(cells[0].getAttribute("data-span-y") ?? "1").toBe("1");
    expect(cells[2].classList.contains("bloom-skip")).toBe(false);
  });
});

describe("the host's chance to open a cell's menu itself", () => {
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );

  afterEach(() => setCellMenuOpenHandler(undefined));

  it("opens the library's menu when no handler is installed", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    rightClick(cells[0]);

    expect(menuPopup()).not.toBe(null);
  });

  it("opens nothing when the handler says it took the cell", () => {
    const { table, cells } = makeTable();
    const asked: { cell: HTMLElement; table: HTMLElement; x: number; y: number }[] = [];
    setCellMenuOpenHandler((cell, t, position) => {
      asked.push({ cell, table: t, x: position.x, y: position.y });
      return true;
    });
    focusCell(cells[0]);
    rightClick(cells[0]);

    expect(menuPopup()).toBe(null);
    // The handler is told everything it needs to put a menu of its own here.
    expect(asked).toEqual([{ cell: cells[0], table, x: 120, y: 120 }]);
  });

  it("leaves the menu to the library when the handler declines", () => {
    const { cells } = makeTable();
    setCellMenuOpenHandler(() => false);
    focusCell(cells[0]);
    rightClick(cells[0]);

    expect(menuPopup()).not.toBe(null);
    expect(menuPopup()!.getAttribute("data-btable-menu")).toBe("cell");
  });

  it("is not asked about a right-click that is not on a cell", () => {
    makeTable();
    let asked = 0;
    setCellMenuOpenHandler(() => {
      asked++;
      return true;
    });
    document.body.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );

    expect(asked).toBe(0);
  });
});

// ===== The border scope chooser =====

describe("the border scope tabs", () => {
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );

  const tabs = () =>
    Array.from(
      menuPopup()?.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]') ?? [],
    );
  const tab = (id: string) =>
    menuPopup()?.querySelector<HTMLButtonElement>(`[role="tab"][data-scope="${id}"]`) ?? null;
  const selectedTab = () =>
    menuPopup()?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]') ?? null;
  const panel = () => menuPopup()?.querySelector<HTMLElement>('[role="tabpanel"]') ?? null;
  const styleToggle = (style: string) =>
    panel()?.querySelector<HTMLButtonElement>(`[data-style="${style}"]`) ?? null;
  const weightToggle = (weight: number) =>
    panel()?.querySelector<HTMLButtonElement>(`[data-weight="${weight}"]`) ?? null;
  const colorInput = () =>
    panel()?.querySelector<HTMLInputElement>('input[aria-label="Border color"]') ?? null;

  // The table pill serves the table that owns the selected cell, so the menu
  // needs a selection before it has a scope to act on.
  const openTableMenu = (cell: HTMLElement) => {
    focusCell(cell);
    click(pill("table"));
    expect(menuPopup()).not.toBe(null);
  };
  const openCellMenuOn = (cell: HTMLElement) => {
    focusCell(cell);
    rightClick(cell);
    expect(menuPopup()).not.toBe(null);
  };
  const openRowMenu = (cell: HTMLElement) => {
    focusCell(cell);
    click(pill("row"));
    expect(menuPopup()).not.toBe(null);
  };

  afterEach(() => {
    setCellMenuItemFilter(undefined);
    closeAnyMenu();
  });

  // The popup closes on an outside mousedown, which is also how a test leaves
  // Border Brush mode between cases.
  function closeAnyMenu() {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  }

  it("shows four tabs with All selected by default", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);

    expect(tabs().map((t) => t.dataset.scope)).toEqual(["all", "outer", "inner", "brush"]);
    expect(tabs().map((t) => t.textContent)).toEqual([
      "All",
      "Outer",
      "Inner",
      "Border Brush",
    ]);
    expect(selectedTab()!.dataset.scope).toBe("all");
    expect(panel()!.textContent).toContain("Every edge in the table");
  });

  it("disables Inner in the cell menu and enables it in a row menu", () => {
    const { cells } = makeTable();
    openCellMenuOn(cells[0]);
    expect(tab("inner")!.getAttribute("aria-disabled")).toBe("true");
    expect(tab("inner")!.disabled).toBe(true);
    closeAnyMenu();

    openRowMenu(cells[0]);
    expect(tab("inner")!.hasAttribute("aria-disabled")).toBe(false);
    expect(tab("inner")!.disabled).toBe(false);
  });

  it("remembers the chosen tab across closing and reopening the menu", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);
    click(tab("outer")!);
    expect(selectedTab()!.dataset.scope).toBe("outer");
    closeAnyMenu();

    openTableMenu(cells[0]);
    expect(selectedTab()!.dataset.scope).toBe("outer");
    expect(panel()!.textContent).toContain("The four outside edges of the table");
  });

  it("changes no border when a tab is clicked", () => {
    const { table, cells } = makeTable();
    openTableMenu(cells[0]);
    const before = table.outerHTML;

    click(tab("outer")!);
    click(tab("inner")!);

    expect(table.outerHTML).toBe(before);
  });

  it("applies a style to the outer edges only, once Outer is chosen", () => {
    const { table, cells } = makeTable();
    openRowMenu(cells[0]);
    click(tab("outer")!);

    click(styleToggle("dashed")!);

    // The row's own top is outer; the boundary to its row-mate is not.
    expect(cells[0].style.borderTopStyle).toBe("dashed");
    expect(cells[0].style.borderRightStyle).not.toBe("dashed");
    expect(table.getAttribute("data-edges-h")).toContain("dashed");
  });

  it("applies a weight to the inner edges only, once Inner is chosen", () => {
    const { cells } = makeTable();
    openRowMenu(cells[0]);
    click(tab("inner")!);

    click(weightToggle(2)!);

    expect(cells[0].style.borderRightWidth).toBe("2px");
    expect(cells[0].style.borderTopWidth).not.toBe("2px");
  });

  it("loads the brush instead of applying, once Border Brush is chosen", () => {
    const { table, cells } = makeTable();
    openTableMenu(cells[0]);
    const before = table.outerHTML;

    click(tab("brush")!);
    expect(isBorderBrushModeActive()).toBe(true);
    expect(panel()!.textContent).toContain("then click edges in the table");

    click(styleToggle("dotted")!);

    expect(table.outerHTML).toBe(before);
    expect(isBorderBrushModeActive()).toBe(true);
    // The loaded brush is what the toggles show.
    expect(styleToggle("dotted")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the loaded brush when the selected Border Brush tab is clicked again", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);
    click(tab("brush")!);
    click(styleToggle("dotted")!);
    expect(styleToggle("dotted")!.getAttribute("aria-pressed")).toBe("true");

    click(tab("brush")!);

    expect(isBorderBrushModeActive()).toBe(true);
    expect(styleToggle("dotted")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("ignores a right-click on a cell while the brush is loaded", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);
    click(tab("brush")!);
    click(styleToggle("dotted")!);
    const popup = menuPopup();

    rightClick(cells[1]);

    // The same popup is still open, with the same brush loaded.
    expect(menuPopup()).toBe(popup);
    expect(isBorderBrushModeActive()).toBe(true);
    expect(styleToggle("dotted")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("leaves brush mode for another tab, and when the menu closes", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);

    click(tab("brush")!);
    expect(isBorderBrushModeActive()).toBe(true);
    click(tab("all")!);
    expect(isBorderBrushModeActive()).toBe(false);

    click(tab("brush")!);
    expect(isBorderBrushModeActive()).toBe(true);
    closeAnyMenu();
    expect(isBorderBrushModeActive()).toBe(false);
  });

  it("reloads the brush when a menu opens on a remembered Border Brush", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);
    click(tab("brush")!);
    expect(isBorderBrushModeActive()).toBe(true);

    closeAnyMenu();
    expect(isBorderBrushModeActive()).toBe(false);

    openTableMenu(cells[0]);

    // The selected tab and the loaded brush say the same thing: a menu showing
    // the Brush tab with no brush loaded would paint nothing on a click.
    expect(selectedTab()!.dataset.scope).toBe("brush");
    expect(isBorderBrushModeActive()).toBe(true);
  });

  it("keeps the menu open while the user paints a table", () => {
    const { cells } = makeTable();
    openTableMenu(cells[0]);
    click(tab("brush")!);

    // A press on a table is a stroke, not an outside click.
    cells[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(menuPopup()).not.toBe(null);
    expect(isBorderBrushModeActive()).toBe(true);
  });

  it("shows no color while the edges in scope disagree, and the shared color once they agree", () => {
    // Top perimeter red, every other edge black.
    const red = '{"weight":1,"style":"solid","color":"#ff0000"}';
    const black = '{"weight":1,"style":"solid","color":"#000000"}';
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <div class="bloom-table" id="mixed" data-column-widths="hug,hug" data-row-heights="hug,hug"
        data-edges-h='[[${red},${red}],[${black},${black}],[${black},${black}]]'
        data-edges-v='[[${black},${black},${black}],[${black},${black},${black}]]'>
        <div class="bloom-cell"><div contenteditable="true">a</div></div>
        <div class="bloom-cell"><div contenteditable="true">b</div></div>
        <div class="bloom-cell"><div contenteditable="true">c</div></div>
        <div class="bloom-cell"><div contenteditable="true">d</div></div>
      </div>`;
    const table = wrapper.firstElementChild as HTMLElement;
    document.body.appendChild(table);
    attachTable(table);
    const cells = stubGrid(table);
    // The crossed-out swatch that says "no selection" is the picker's sibling.
    const noColorShown = () =>
      (
        Array.from(colorInput()!.parentElement!.children).find(
          (el) => el.tagName === "DIV",
        ) as HTMLElement
      ).style.display;

    openTableMenu(cells[0]);
    // All: red on top, black elsewhere, so no one color is shown.
    expect(noColorShown()).toBe("block");
    expect(colorInput()!.value).toBe("#ffffff");

    // Outer: the perimeter still mixes red and black.
    click(tab("outer")!);
    expect(noColorShown()).toBe("block");

    // Inner: every interior edge is black, so black is shown.
    click(tab("inner")!);
    expect(noColorShown()).toBe("none");
    expect(colorInput()!.value).toBe("#000000");

    // Border Brush over disagreeing edges still loads a definite color: a
    // stroke has to paint something.
    click(tab("all")!);
    expect(noColorShown()).toBe("block");
    click(tab("brush")!);
    expect(noColorShown()).toBe("none");
    expect(colorInput()!.value).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("drops the color input when the host refuses borderColor, and nothing else", () => {
    const { cells } = makeTable();
    setCellMenuItemFilter((itemId) => itemId !== "borderColor");
    openTableMenu(cells[0]);

    expect(colorInput()).toBe(null);
    expect(tabs().length).toBe(4);
    expect(styleToggle("dashed")).not.toBe(null);
    expect(weightToggle(2)).not.toBe(null);
    // Fill is its own row and is untouched.
    expect(menuPopup()!.querySelector('input[aria-label="Fill"]')).not.toBe(null);
  });

  it("takes the tabs away when every border row is refused", () => {
    const { cells } = makeTable();
    setCellMenuItemFilter(
      (itemId) => !["borderColor", "borderStyle", "borderWeight"].includes(itemId),
    );
    openTableMenu(cells[0]);

    expect(tabs().length).toBe(0);
    expect(panel()).toBe(null);
    expect(menuPopup()!.querySelector('input[aria-label="Fill"]')).not.toBe(null);
  });
});

describe("the padding slider", () => {
  it("names what the padding surrounds", () => {
    expect(paddingLabel("text")).toBe("Padding between border and text");
    expect(paddingLabel("image")).toBe("Padding between border and image");
    expect(paddingLabel("video")).toBe("Padding between border and video");
  });

  it("falls back to a neutral name when the selected cells hold different things", () => {
    expect(paddingLabel(undefined)).toBe("Padding inside the cell");
  });

  it("shows the padding the cell actually has when none has been set on it", () => {
    const cell = document.createElement("div");
    cell.className = "bloom-cell";
    // Stands in for the stylesheet's --cell-padding, which happy-dom does not apply.
    cell.style.padding = "8px 10px";
    document.body.appendChild(cell);
    expect(cell.hasAttribute("data-pad"), "Sanity check: no padding set on the cell").toBe(false);
    expect(effectivePaddingPx(cell)).toBe(8);
    cell.remove();
  });

  it("shows the padding set on the cell when there is one", () => {
    const cell = document.createElement("div");
    cell.className = "bloom-cell";
    cell.setAttribute("data-pad", "3px");
    cell.style.padding = "8px 10px";
    document.body.appendChild(cell);
    expect(effectivePaddingPx(cell)).toBe(3);
    cell.remove();
  });
});

describe("the host's own menu section", () => {
  const openCellMenuOn = (cell: HTMLElement) => {
    focusCell(cell);
    cell.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    );
    // Sanity check: every assertion below reads this popup.
    expect(menuPopup()).not.toBe(null);
  };
  const hostSection = () => menuPopup()?.querySelector<HTMLElement>("[data-host-section]") ?? null;
  // A deferred unmount runs on a timer.
  const afterTimers = () => new Promise((resolve) => setTimeout(resolve, 20));
  // Every call the provider got, how many of its sections are mounted, and what
  // React logged. Each test gets its own tally, because a menu that an earlier
  // test left open unmounts on a timer that can fire during a later test.
  let asked: Array<{ scope: HostMenuSectionScope; cells: HTMLElement[] }>;
  let tally: { mounted: number; mounts: number };
  let reactErrors: unknown[];
  const originalError = console.error;

  const Languages = (props: {
    scope: string;
    count: number;
    tally: { mounted: number; mounts: number };
  }) => {
    useLayoutEffect(() => {
      props.tally.mounts++;
      props.tally.mounted++;
      return () => {
        props.tally.mounted--;
      };
    }, []);
    return createElement("div", { "data-host-section": props.scope }, `Languages for ${props.count}`);
  };

  beforeEach(() => {
    asked = [];
    tally = { mounted: 0, mounts: 0 };
    reactErrors = [];
    console.error = (...args: unknown[]) => reactErrors.push(args[0]);
    setHostMenuSectionProvider((scope, cells) => {
      asked.push({ scope, cells });
      return createElement(Languages, { scope, count: cells.length, tally });
    });
  });
  afterEach(() => {
    setHostMenuSectionProvider(undefined);
    console.error = originalError;
  });

  it("is asked about the row's cells and drawn after Content Type in the Row menu", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    click(pill("row"));

    expect(asked.map((a) => a.scope)).toEqual(["row"]);
    expect(asked[0].cells).toEqual([cells[0], cells[1]]);
    const section = hostSection();
    expect(section?.textContent).toBe("Languages for 2");
    // It comes after the Content Type row and before the Format section.
    const text = menuPopup()!.textContent!;
    expect(text.indexOf("Content Type")).toBeLessThan(text.indexOf("Languages for 2"));
    expect(text.indexOf("Languages for 2")).toBeLessThan(text.indexOf("Format"));
  });

  it("is asked about every cell for the Table menu and the column's cells for the Column menu", () => {
    const { cells } = makeTable();
    focusCell(cells[1]);
    click(pill("table"));
    expect(asked[asked.length - 1]?.scope).toBe("table");
    expect(asked[asked.length - 1]?.cells.length).toBe(4);

    click(pill("column"));
    expect(asked[asked.length - 1]?.scope).toBe("column");
    expect(asked[asked.length - 1]?.cells).toEqual([cells[1], cells[3]]);
  });

  it("is asked about the one cell for the Cell menu", () => {
    const { cells } = makeTable();
    openCellMenuOn(cells[2]);

    expect(asked[asked.length - 1]?.scope).toBe("cell");
    expect(asked[asked.length - 1]?.cells).toEqual([cells[2]]);
    expect(hostSection()?.textContent).toBe("Languages for 1");
  });

  it("mounts and unmounts in the Cell menu with no React warnings", async () => {
    const { cells } = makeTable();
    openCellMenuOn(cells[2]);
    expect(tally.mounted).toBe(1);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await afterTimers();

    expect(tally.mounted).toBe(0);
    expect(reactErrors).toEqual([]);
  });

  it("mounts and unmounts in the Row menu with no React warnings", async () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    click(pill("row"));
    expect(tally.mounted).toBe(1);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menuPopup()).toBe(null);
    await afterTimers();

    expect(tally.mounted).toBe(0);
    expect(reactErrors).toEqual([]);
  });

  it("is asked again and shows the new section after a content-type change in the Cell menu", async () => {
    let calls = 0;
    setHostMenuSectionProvider(() => {
      calls++;
      return createElement("div", { "data-host-section": "cell" }, `Call ${calls}`);
    });
    const { cells } = makeTable();
    openCellMenuOn(cells[2]);
    expect(hostSection()?.textContent).toBe("Call 1");

    const otherType = Array.from(
      menuPopup()!.querySelectorAll<HTMLElement>("[data-ct-id]"),
    ).find((b) => b.getAttribute("aria-pressed") !== "true");
    // Sanity check: the menu offers a type the cell does not have yet.
    expect(otherType).toBeDefined();
    click(otherType!);
    // React renders the click's state change in a microtask.
    await Promise.resolve();

    expect(hostSection()?.textContent).toBe(`Call ${calls}`);
    expect(calls).toBeGreaterThan(1);
  });

  // A cell's type that the cell does not have yet, from the open menu.
  const otherContentType = () => {
    const button = Array.from(menuPopup()!.querySelectorAll<HTMLElement>("[data-ct-id]")).find(
      (b) => b.getAttribute("aria-pressed") !== "true",
    );
    // Sanity check: the menu offers a type the cell does not have yet.
    expect(button).toBeDefined();
    return button!;
  };

  it("mounts the host's controls afresh after a content-type change in the Row menu", () => {
    const { cells } = makeTable();
    focusCell(cells[0]);
    click(pill("row"));
    expect(tally.mounts).toBe(1);

    click(otherContentType());

    expect(tally.mounts).toBe(2);
    expect(tally.mounted).toBe(1);
  });

  it("mounts the host's controls afresh after a content-type change in the Cell menu", async () => {
    const { cells } = makeTable();
    openCellMenuOn(cells[2]);
    expect(tally.mounts).toBe(1);

    click(otherContentType());
    // React renders the click's state change in a microtask.
    await Promise.resolve();

    expect(tally.mounts).toBe(2);
    expect(tally.mounted).toBe(1);
  });

  it("brings a menu that grows past the window's bottom back inside it", () => {
    const original = globalThis.ResizeObserver;
    let notifyResize: (() => void) | undefined;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this as unknown as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      const { cells } = makeTable();
      focusCell(cells[0]);
      click(pill("row"));
      const popup = menuPopup()!;
      // The menu sits 100px above the window's bottom, then grows to 300px.
      const top = window.innerHeight - 100;
      popup.getBoundingClientRect = () => ({ left: 10, top }) as DOMRect;
      Object.defineProperty(popup, "offsetHeight", { value: 300, configurable: true });

      notifyResize!();

      expect(popup.style.top).toBe(`${window.innerHeight - 300 - 4}px`);
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it("leaves no section where the host answers undefined", () => {
    setHostMenuSectionProvider(() => undefined);
    const { cells } = makeTable();
    focusCell(cells[0]);
    click(pill("row"));

    expect(menuPopup()).not.toBe(null);
    expect(hostSection()).toBe(null);
    expect(menuPopup()!.querySelector<HTMLElement>('[data-btable-host-section="row"]')?.style.display).toBe(
      "none",
    );
  });
});

describe("the host's own cell setting", () => {
  afterEach(() => setHostCellSettings(undefined));

  it("is copied into a new row's cells from the row it was inserted beside", () => {
    const { table, cells } = makeTable();
    cells[0].setAttribute("data-host-languages", "V,N1");
    cells[1].setAttribute("data-host-languages", "N1");
    setHostCellSettings({
      snapshot: (cell) => cell.getAttribute("data-host-languages") ?? undefined,
      apply: (cell, value) =>
        value === undefined
          ? cell.removeAttribute("data-host-languages")
          : cell.setAttribute("data-host-languages", value),
    });

    addRow(table, false, 0);

    const all = Array.from(table.querySelectorAll<HTMLElement>(".bloom-cell"));
    expect(all.length).toBe(6);
    expect(all.slice(4).map((c) => c.getAttribute("data-host-languages"))).toEqual(["V,N1", "N1"]);
  });

  it("is cleared where the source cell has none", () => {
    const { cells } = makeTable();
    cells[1].setAttribute("data-host-languages", "V");
    setHostCellSettings({
      snapshot: (cell) => cell.getAttribute("data-host-languages") ?? undefined,
      apply: (cell, value) =>
        value === undefined
          ? cell.removeAttribute("data-host-languages")
          : cell.setAttribute("data-host-languages", value),
    });
    // Sanity check: only the second cell has a setting to copy.
    expect(cells[0].hasAttribute("data-host-languages")).toBe(false);

    // Paste properties from the first cell, which has none, onto the second.
    applyCellSettings(cells[1], snapshotCellSettings(cells[0]));

    expect(cells[1].hasAttribute("data-host-languages")).toBe(false);
  });

  it("is left alone by a snapshot taken before any host installed one", () => {
    const { cells } = makeTable();
    const snap = snapshotCellSettings(cells[0]);
    cells[1].setAttribute("data-host-languages", "V");
    setHostCellSettings({
      snapshot: () => undefined,
      apply: (cell) => cell.removeAttribute("data-host-languages"),
    });

    applyCellSettings(cells[1], snap);

    expect(cells[1].getAttribute("data-host-languages")).toBe("V");
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test";
import { attachTable, detachTable } from "./attach";
import { tableHistoryManager } from "./history";
import { resetTableSizeButtons } from "./table-size-buttons";

// happy-dom gives every element a zero rect, so the edge detection has nothing
// to aim at until we hand each cell a rect of its own.
function stubRect(el: HTMLElement, left: number, top: number, right: number, bottom: number) {
  el.getBoundingClientRect = () =>
    ({
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      x: left,
      y: top,
    }) as DOMRect;
}

// Two columns x two rows, each cell 100x50, starting at (100,100), filling a
// table whose box is 100..300 x 100..200.
function layOutGrid(table: HTMLElement) {
  stubRect(table, 100, 100, 300, 200);
  const cells = Array.from(table.querySelectorAll<HTMLElement>(".bloom-cell"));
  cells.forEach((cell, i) => {
    const column = i % 2;
    const row = Math.floor(i / 2);
    const left = 100 + column * 100;
    const top = 100 + row * 50;
    stubRect(cell, left, top, left + 100, top + 50);
    const child = cell.firstElementChild as HTMLElement | null;
    if (child) stubRect(child, left, top, left + 100, top + 50);
  });
  return cells;
}

function makeTable(columnWidths: string, rowHeights: string, firstCellAttrs = ""): HTMLElement {
  document.body.innerHTML = `
    <div class="bloom-table" data-column-widths="${columnWidths}" data-row-heights="${rowHeights}">
      <div class="bloom-cell" ${firstCellAttrs}><div contenteditable>1</div></div>
      <div class="bloom-cell"><div contenteditable>2</div></div>
      <div class="bloom-cell"><div contenteditable>3</div></div>
      <div class="bloom-cell"><div contenteditable>4</div></div>
    </div>`;
  const table = document.querySelector(".bloom-table") as HTMLElement;
  attachTable(table);
  return table;
}

const boundaryHighlight = () =>
  document.querySelector<HTMLElement>('[data-table-overlay="resize-boundary"]');

function mouseDownAt(el: HTMLElement, clientX: number, clientY: number) {
  el.dispatchEvent(new MouseEvent("mousedown", { clientX, clientY, bubbles: true }));
}

function moveDocument(clientX: number, clientY: number) {
  document.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY, bubbles: true }));
}

function mouseUp() {
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

function columnWidths(table: HTMLElement): string[] {
  return (table.getAttribute("data-column-widths") || "").split(",");
}

function rowHeights(table: HTMLElement): string[] {
  return (table.getAttribute("data-row-heights") || "").split(",");
}

// Rows are stored in mm.
function pxToMm(px: number): number {
  return px * (25.4 / 96);
}

// The detail of the newest history entry: which line was resized, and to what.
function lastHistoryDetail(): string | undefined {
  const entries = tableHistoryManager.getEntriesForDebug();
  return entries[entries.length - 1]?.detail;
}

describe("drag to resize", () => {
  beforeEach(() => {
    tableHistoryManager.reset();
    document.body.innerHTML = "";
    resetTableSizeButtons();
    document.body.style.cursor = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("lets a hover over a cell edge reach document-level listeners", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    let seenAtDocument = 0;
    const spy = () => {
      seenAtDocument++;
    };
    document.addEventListener("mousemove", spy);
    try {
      // x=198 is inside the 5px band at the cell's right edge (rect 100..200),
      // so the resize cursor appears - and the move must still bubble, or the
      // proximity gate and ProximityDiv would freeze while the cursor slides
      // along the edge toward the row/column buttons.
      child.dispatchEvent(new MouseEvent("mousemove", { clientX: 198, clientY: 120, bubbles: true }));
      expect(child.style.cursor).toBe("ew-resize");
      expect(seenAtDocument).toBe(1);
    } finally {
      document.removeEventListener("mousemove", spy);
      detachTable(table);
    }
  });

  it("clears the cursor it put on a cell's content when the hover moves on", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    const edgeChild = cells[0].firstElementChild as HTMLElement;
    const otherChild = cells[2].firstElementChild as HTMLElement;

    edgeChild.dispatchEvent(new MouseEvent("mousemove", { clientX: 198, clientY: 120, bubbles: true }));
    expect(edgeChild.style.cursor).toBe("ew-resize");

    // Away from any edge: the old element loses its cursor and the new one never
    // gains an inline style (which would otherwise end up in saved content).
    otherChild.dispatchEvent(new MouseEvent("mousemove", { clientX: 140, clientY: 170, bubbles: true }));
    expect(edgeChild.style.cursor).toBe("");
    expect(otherChild.style.cursor).toBe("");

    detachTable(table);
  });

  it("draws the boundary line a hover over a column edge would grab", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(new MouseEvent("mousemove", { clientX: 198, clientY: 120, bubbles: true }));

    const line = boundaryHighlight()!;
    expect(line).not.toBe(null);
    expect(line.style.display).toBe("block");
    // The 4px line straddles column 0's right edge at x=200...
    expect(line.style.left).toBe("198px");
    expect(line.style.width).toBe("4px");
    // ...and runs the full height of the table's cells (two rows of 50).
    expect(line.style.top).toBe("100px");
    expect(line.style.height).toBe("100px");

    // Away from any edge it goes again.
    child.dispatchEvent(new MouseEvent("mousemove", { clientX: 140, clientY: 120, bubbles: true }));
    expect(line.style.display).toBe("none");

    detachTable(table);
  });

  it("draws the boundary line across the table for a row edge", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(new MouseEvent("mousemove", { clientX: 140, clientY: 148, bubbles: true }));

    const line = boundaryHighlight()!;
    expect(line.style.display).toBe("block");
    expect(line.style.top).toBe("148px");
    expect(line.style.height).toBe("4px");
    expect(line.style.left).toBe("100px");
    expect(line.style.width).toBe("200px");

    detachTable(table);
  });

  it("takes the boundary line away when the drag ends", () => {
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(new MouseEvent("mousemove", { clientX: 198, clientY: 120, bubbles: true }));
    expect(boundaryHighlight()!.style.display).toBe("block");

    mouseDownAt(child, 198, 120);
    moveDocument(238, 120);
    mouseUp();

    expect(boundaryHighlight()!.style.display).toBe("none");

    detachTable(table);
  });

  it("starts a drag from the width a column is drawn at, not the width it stores", () => {
    // 40mm is ~151px, but the column is drawn 100px wide (the table has shrunk
    // its fixed columns to fit), so the line starts under the pointer.
    const table = makeTable("40mm,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(208, 120);

    expect(parseFloat(columnWidths(table)[0])).toBeCloseTo(110, 1);

    mouseUp();
    detachTable(table);
  });

  it("measures and moves in CSS pixels when the host zooms the page", () => {
    // The page is drawn at twice its size: the table is 200 CSS px wide but 400
    // screen px, and each "fill" column 100 CSS px but 200 screen px. Starting
    // a drag must not jump the column to 200px, and 40 screen px of pointer
    // movement is 20 CSS px.
    const table = makeTable("fill,fill", "hug,hug");
    layOutGrid(table);
    stubRect(table, 100, 100, 500, 300);
    Object.defineProperty(table, "offsetWidth", { configurable: true, value: 200 });
    const cells = Array.from(table.querySelectorAll<HTMLElement>(".bloom-cell"));
    cells.forEach((cell, i) => {
      const left = 100 + (i % 2) * 200;
      const top = 100 + Math.floor(i / 2) * 100;
      stubRect(cell, left, top, left + 200, top + 100);
      stubRect(cell.firstElementChild as HTMLElement, left, top, left + 200, top + 100);
    });
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 298, 150);
    moveDocument(338, 150);

    expect(columnWidths(table)[0]).toBe("120px");

    mouseUp();
    detachTable(table);
  });

  it("stops a drag where the table is full, so pulling further changes nothing", () => {
    // The table is 200px wide and the "hug" column keeps its 60px floor, so the
    // first column can grow to 140px and no further.
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(238, 120);
    expect(columnWidths(table)[0]).toBe("140px");
    moveDocument(400, 120);
    expect(columnWidths(table)[0]).toBe("140px");

    mouseUp();
    detachTable(table);
  });

  it("lets the last column and row be dragged smaller at the table's outline", () => {
    // The table is full, so its outline can only move inwards.
    const table = makeTable("100px,hug", "hug,40px");
    const cells = layOutGrid(table);
    const bottomRight = cells[3].firstElementChild as HTMLElement; // 200..300 x 150..200

    bottomRight.dispatchEvent(new MouseEvent("mousemove", { clientX: 298, clientY: 170, bubbles: true }));
    expect(bottomRight.style.cursor).toBe("ew-resize");

    mouseDownAt(bottomRight, 298, 170);
    moveDocument(278, 170);
    mouseUp();
    expect(columnWidths(table)).toEqual(["100px", "80px"]);

    mouseDownAt(bottomRight, 240, 198);
    moveDocument(240, 188);
    mouseUp();
    const heights = rowHeights(table);
    expect(heights[0]).toBe("hug");
    // Drawn 50px high when the drag began, 10px less now.
    expect(parseFloat(heights[1])).toBeCloseTo(pxToMm(40), 1);

    detachTable(table);
  });

  it("changes nothing when the outline of a full table is pulled outwards", () => {
    // The first column is "fill" and could give up 40px down to its floor, but
    // pulling the outline cannot move it, so nothing may move inside either.
    const table = makeTable("fill,100px", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[1].firstElementChild as HTMLElement; // 200..300, the outline at 300

    mouseDownAt(child, 298, 120);
    moveDocument(338, 120);
    mouseUp();

    expect(columnWidths(table)).toEqual(["fill", "100px"]);
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("lets a line take space only from the tracks after it", () => {
    // A full table: the "fill" column could give up 40px, but it lies before
    // the line between the two fixed columns, and the fixed column after it has
    // none to give, so pulling that line right moves nothing.
    document.body.innerHTML = `
      <div class="bloom-table" data-column-widths="fill,100px,100px" data-row-heights="hug">
        <div class="bloom-cell"><div contenteditable>1</div></div>
        <div class="bloom-cell"><div contenteditable>2</div></div>
        <div class="bloom-cell"><div contenteditable>3</div></div>
      </div>`;
    const table = document.querySelector(".bloom-table") as HTMLElement;
    attachTable(table);
    stubRect(table, 100, 100, 400, 150);
    const cells = Array.from(table.querySelectorAll<HTMLElement>(".bloom-cell"));
    cells.forEach((cell, i) => {
      stubRect(cell, 100 + i * 100, 100, 200 + i * 100, 150);
      stubRect(cell.firstElementChild as HTMLElement, 100 + i * 100, 100, 200 + i * 100, 150);
    });
    const middle = cells[1].firstElementChild as HTMLElement;

    mouseDownAt(middle, 298, 120);
    moveDocument(330, 120);
    mouseUp();

    expect(columnWidths(table)).toEqual(["fill", "100px", "100px"]);
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("never widens a column narrower than the drag minimum when it is dragged narrower", () => {
    const table = makeTable("100px,30px", "hug,hug");
    const cells = layOutGrid(table);
    // The second column is drawn 30px wide (200..230), short of the table's edge.
    for (const cell of [cells[1], cells[3]]) {
      const { top, bottom } = cell.getBoundingClientRect();
      stubRect(cell, 200, top, 230, bottom);
      stubRect(cell.firstElementChild as HTMLElement, 200, top, 230, bottom);
    }
    const child = cells[1].firstElementChild as HTMLElement;

    mouseDownAt(child, 228, 120);
    moveDocument(218, 120);
    mouseUp();

    expect(columnWidths(table)).toEqual(["100px", "30px"]);

    detachTable(table);
  });

  it("leaves a full table's last column as it was when a drag at the outline ends where it began", () => {
    // Every column is fixed and the table is full, so the last column already
    // sits at its limit. A drag that goes out and comes back changes nothing.
    const table = makeTable("100px,100px", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[1].firstElementChild as HTMLElement; // 200..300, the outline at 300

    mouseDownAt(child, 298, 120);
    moveDocument(330, 120);
    moveDocument(298, 120);
    mouseUp();

    expect(columnWidths(table)).toEqual(["100px", "100px"]);
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  // 150px + 150px in a table 200px wide: both are drawn 100px wide, the second
  // from 200 to the outline at 300.
  function makeOverFullTable(): { table: HTMLElement; cells: HTMLElement[]; lastColumn: HTMLElement } {
    const table = makeTable("150px,150px", "hug,hug");
    const cells = layOutGrid(table);
    return { table, cells, lastColumn: cells[1].firstElementChild as HTMLElement };
  }

  // Drag the over-full table's outline in by 20px.
  function dragOverFullOutlineIn(lastColumn: HTMLElement): void {
    mouseDownAt(lastColumn, 298, 120);
    moveDocument(278, 120);
    mouseUp();
  }

  it("stores an over-full table's fixed columns as drawn when one of them is dragged", () => {
    // Dragging the outline in by 20px makes the second column 80px; the first
    // keeps the 100px it is drawn at, rather than taking a bigger share of the table.
    const { table, lastColumn } = makeOverFullTable();

    dragOverFullOutlineIn(lastColumn);
    expect(columnWidths(table)).toEqual(["100px", "80px"]);

    // One undo puts back both columns' stored widths.
    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(columnWidths(table)).toEqual(["150px", "150px"]);

    detachTable(table);
  });

  it("writes nothing when a press on an over-full table's line moves too little to be a drag", () => {
    const { table, lastColumn } = makeOverFullTable();

    mouseDownAt(lastColumn, 298, 120);
    moveDocument(296, 120);
    mouseUp();

    expect(table.getAttribute("data-column-widths")).toBe("150px,150px");
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("writes nothing when an over-full table's outline is pulled outward, which cannot move it", () => {
    const { table, lastColumn } = makeOverFullTable();

    mouseDownAt(lastColumn, 298, 120);
    moveDocument(330, 120);
    mouseUp();

    expect(table.getAttribute("data-column-widths")).toBe("150px,150px");
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("lets a column of an over-full table be dragged back to the edge, where it fills", () => {
    const { table, cells, lastColumn } = makeOverFullTable();
    dragOverFullOutlineIn(lastColumn);
    expect(columnWidths(table)).toEqual(["100px", "80px"]);

    // Now drawn 80px wide (200..280), short of the table's edge at 300.
    for (const cell of [cells[1], cells[3]]) {
      const { top, bottom } = cell.getBoundingClientRect();
      stubRect(cell, 200, top, 280, bottom);
      stubRect(cell.firstElementChild as HTMLElement, 200, top, 280, bottom);
    }
    mouseDownAt(lastColumn, 278, 120);
    moveDocument(320, 120);
    mouseUp();
    expect(columnWidths(table)).toEqual(["100px", "fill"]);

    detachTable(table);
  });

  it("makes the last column fill when it is dragged to the table's edge and the others are fixed", () => {
    // 100px + 60px in a table 240px wide leaves 80px empty. Dragging the last
    // column to the edge makes it "fill", so it stays at the edge when the
    // container changes size; undo gives back its width.
    const table = makeTable("100px,60px", "hug,hug");
    const cells = layOutGrid(table);
    stubRect(table, 100, 100, 340, 200);
    const child = cells[1].firstElementChild as HTMLElement; // drawn 200..300

    mouseDownAt(child, 298, 120);
    moveDocument(318, 120);
    expect(columnWidths(table)[1]).toBe("120px");
    moveDocument(400, 120);
    expect(columnWidths(table)[1]).toBe("fill");
    mouseUp();

    expect(columnWidths(table)[0]).toBe("100px");
    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(columnWidths(table)).toEqual(["100px", "60px"]);

    detachTable(table);
  });

  it("resizes the last column a merged cell covers, not the one it starts in", () => {
    // Three columns, so that the merge of the first two ends at a boundary
    // between columns rather than at the table's outline.
    document.body.innerHTML = `
      <div class="bloom-table" data-column-widths="hug,50px,hug" data-row-heights="hug">
        <div class="bloom-cell" data-span-x="2"><div contenteditable>1</div></div>
        <div class="bloom-cell bloom-skip"><div contenteditable>2</div></div>
        <div class="bloom-cell"><div contenteditable>3</div></div>
      </div>`;
    const table = document.querySelector(".bloom-table") as HTMLElement;
    attachTable(table);
    stubRect(table, 100, 100, 400, 150);
    const merged = table.querySelector<HTMLElement>(".bloom-cell")!;
    const child = merged.firstElementChild as HTMLElement;
    // The merged cell's rect covers columns 0 and 1: 100..300.
    stubRect(merged, 100, 100, 300, 150);
    stubRect(child, 100, 100, 300, 150);

    mouseDownAt(child, 298, 120);
    moveDocument(308, 120);

    // Its visible right edge is column 1's boundary, so column 1 moves and
    // column 0 (whose boundary sits inside the merge) is left alone.
    expect(columnWidths(table)[0]).toBe("hug");
    expect(parseFloat(columnWidths(table)[1])).toBeCloseTo(60, 1);
    expect(columnWidths(table)[2]).toBe("hug");

    mouseUp();
    detachTable(table);
  });

  it("lets the last row grow into the empty table below rows that hug their text", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    stubRect(table, 100, 100, 300, 260); // 60px of empty table below row 1
    const child = cells[2].firstElementChild as HTMLElement; // row 1 is y=150..200

    mouseDownAt(child, 140, 198);
    moveDocument(140, 218);
    mouseUp();

    const heights = rowHeights(table);
    expect(heights[0]).toBe("hug");
    expect(heights[1]).toMatch(/^[0-9]+(\.[0-9])?mm$/);
    // The row was measured at its 50px when the drag began, and grew by 20px.
    expect(parseFloat(heights[1])).toBeCloseTo(pxToMm(70), 1);

    detachTable(table);
  });

  // An outer table of two 100px columns and one row, at 100..300 x 100..150 in
  // a table box 300px wide (so a column can grow), whose first cell (100..200)
  // holds a nested table of two columns. The nested
  // table fills the host cell's padding box, so it sits `hostBorder` inside the
  // host's own edge. Returns the content of the nested table's last cell, whose
  // right edge is the nested table's right edge.
  function layOutNestedInHost(hostBorder: number) {
    document.body.innerHTML = `
      <div class="bloom-table" id="outer" data-column-widths="100px,100px" data-row-heights="hug">
        <div class="bloom-cell" id="host" data-content-type="table">
          <div class="bloom-table" id="inner" data-column-widths="hug,hug" data-row-heights="hug">
            <div class="bloom-cell"><div contenteditable>a</div></div>
            <div class="bloom-cell" id="innerLast"><div contenteditable>b</div></div>
          </div>
        </div>
        <div class="bloom-cell"><div contenteditable>2</div></div>
      </div>`;
    const outer = document.getElementById("outer")!;
    const inner = document.getElementById("inner")!;
    attachTable(outer);
    const b = hostBorder;
    stubRect(outer, 100, 100, 400, 150);
    stubRect(document.getElementById("host")!, 100, 100, 200, 150);
    stubRect(inner, 100 + b, 100 + b, 200 - b, 150 - b);
    const innerLast = document.getElementById("innerLast")!;
    const innerLastChild = innerLast.firstElementChild as HTMLElement;
    stubRect(innerLast, 150, 100 + b, 200 - b, 150 - b);
    stubRect(innerLastChild, 150, 100 + b, 200 - b, 150 - b);
    return { outer, inner, innerLastChild };
  }

  it("gives a nested column divider priority over the outer row at its foot", () => {
    // The host cell sits in the first of two outer rows, so the nested table's
    // bottom edge lies on the line between the outer rows. The nested table's
    // column divider ends on that line; a press at that junction is near both
    // the nested column line and the outer row line, and resizes the nested
    // column.
    const { outer, inner } = layOutNestedInHost(0);
    outer.setAttribute("data-row-heights", "hug,hug");
    outer.insertAdjacentHTML(
      "beforeend",
      `<div class="bloom-cell"><div contenteditable>3</div></div>
       <div class="bloom-cell"><div contenteditable>4</div></div>`,
    );
    stubRect(outer, 100, 100, 400, 200);
    const innerFirst = inner.querySelector<HTMLElement>(".bloom-cell")!;
    const innerFirstChild = innerFirst.firstElementChild as HTMLElement;
    stubRect(innerFirst, 100, 100, 150, 150);
    stubRect(innerFirstChild, 100, 100, 150, 150);

    innerFirstChild.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 148, clientY: 148, bubbles: true }),
    );

    expect(tableHistoryManager.getLastOperationLabel()).toBe("Auto-size Column");
    expect(outer.getAttribute("data-row-heights")).toBe("hug,hug");

    detachTable(outer);
  });

  it("hands the whole of a nested table's edge band to the outer table, inside a thick host border", () => {
    const { outer, innerLastChild } = layOutNestedInHost(4);

    // x=192 is in the nested table's band (191..196) but not the host's (195..200).
    mouseDownAt(innerLastChild, 192, 120);
    moveDocument(212, 120);
    mouseUp();

    expect(parseFloat(columnWidths(outer)[0])).toBeCloseTo(120, 1);
    expect(columnWidths(outer)[1]).toBe("100px");

    detachTable(outer);
  });

  it("hands a nested table's outline to the table that holds it", () => {
    const { outer, inner, innerLastChild } = layOutNestedInHost(0);

    // The nested table's right edge is the host cell's right edge, the boundary
    // between the outer table's two columns, so the drag resizes outer column 0.
    mouseDownAt(innerLastChild, 198, 120);
    moveDocument(218, 120);
    mouseUp();

    expect(parseFloat(columnWidths(outer)[0])).toBeCloseTo(120, 1);
    expect(columnWidths(outer)[1]).toBe("100px");
    expect(inner.getAttribute("data-column-widths")).toBe("hug,hug");

    // Its bottom edge is the host cell's bottom, the outer table's one row, so
    // dragging it up shrinks that row, not the nested table's.
    mouseDownAt(innerLastChild, 170, 148);
    moveDocument(170, 138);
    mouseUp();
    expect(parseFloat(outer.getAttribute("data-row-heights")!)).toBeCloseTo(pxToMm(40), 1);
    expect(inner.getAttribute("data-row-heights")).toBe("hug");

    detachTable(outer);
  });

  // An outer table of two 100px columns and one row, whose first cell is a
  // 100x100 box at 100..200 x 100..200 holding a nested table of two tracks along
  // `type`: two rows stacked, or two columns side by side. The first track is
  // drawn `firstSize` px and the second takes the rest of the cell. Returns the
  // content of the first track's cell, whose bottom (row) or right (column) edge
  // is the line between the two tracks.
  function layOutNestedPair(
    type: "row" | "column",
    sizes: string,
    firstSize: number,
  ): { outer: HTMLElement; inner: HTMLElement; firstChild: HTMLElement } {
    const columns = type === "column" ? sizes : "fill";
    const rows = type === "row" ? sizes : "fill";
    document.body.innerHTML = `
      <div class="bloom-table" id="outer" data-column-widths="100px,100px" data-row-heights="hug">
        <div class="bloom-cell" id="host" data-content-type="table">
          <div class="bloom-table" id="inner" data-column-widths="${columns}" data-row-heights="${rows}">
            <div class="bloom-cell" id="first"><div contenteditable>a</div></div>
            <div class="bloom-cell" id="second"><div contenteditable>b</div></div>
          </div>
        </div>
        <div class="bloom-cell"><div contenteditable>2</div></div>
      </div>`;
    const outer = document.getElementById("outer")!;
    const inner = document.getElementById("inner")!;
    attachTable(outer);
    stubRect(outer, 100, 100, 400, 200);
    stubRect(document.getElementById("host")!, 100, 100, 200, 200);
    stubRect(inner, 100, 100, 200, 200);
    const first = document.getElementById("first")!;
    const second = document.getElementById("second")!;
    const firstChild = first.firstElementChild as HTMLElement;
    const split = 100 + firstSize;
    if (type === "row") {
      for (const el of [first, firstChild]) stubRect(el, 100, 100, 200, split);
      for (const el of [second, second.firstElementChild as HTMLElement])
        stubRect(el, 100, split, 200, 200);
    } else {
      for (const el of [first, firstChild]) stubRect(el, 100, 100, split, 200);
      for (const el of [second, second.firstElementChild as HTMLElement])
        stubRect(el, split, 100, 200, 200);
    }
    return { outer, inner, firstChild };
  }

  // The stored size of a nested table's first track along `type`, in px.
  function firstTrackPx(inner: HTMLElement, type: "row" | "column"): number {
    const size = (type === "row" ? rowHeights(inner) : columnWidths(inner))[0];
    if (size.endsWith("mm")) return parseFloat(size) / (25.4 / 96);
    if (size.endsWith("px")) return parseFloat(size);
    throw new Error(`expected a fixed size after the drag, got "${size}"`);
  }

  // A press just inside the line at `line` (a y for a row, an x for a column)
  // that ends the first track, and a pointer move along the axis to `to`.
  function pressLine(type: "row" | "column", line: number, el: HTMLElement) {
    if (type === "row") mouseDownAt(el, 150, line - 2);
    else mouseDownAt(el, line - 2, 150);
  }
  function moveAlong(type: "row" | "column", to: number) {
    if (type === "row") moveDocument(150, to);
    else moveDocument(to, 150);
  }

  it.each(["row", "column"] as const)(
    "leaves a nested table's later %s 5px when a line is dragged toward it",
    (type) => {
      const { outer, inner, firstChild } = layOutNestedPair(type, "fill,fill", 50);

      pressLine(type, 150, firstChild);
      moveAlong(type, 600); // far past the end of the 100px cell
      mouseUp();

      // The second track keeps 5px of the cell's 100.
      expect(firstTrackPx(inner, type)).toBeCloseTo(95, 0);
      expect(outer.getAttribute("data-column-widths")).toBe("100px,100px");
      expect(outer.getAttribute("data-row-heights")).toBe("hug");

      detachTable(outer);
    },
  );

  it.each(["row", "column"] as const)(
    "lets a drag make a nested table's %s as small as 5px, and no smaller",
    (type) => {
      const { outer, inner, firstChild } = layOutNestedPair(type, "fill,fill", 50);

      pressLine(type, 150, firstChild);
      moveAlong(type, 0); // far past the start of the cell
      mouseUp();

      // A top-level table would stop at 50px for a column or 20px for a row.
      expect(firstTrackPx(inner, type)).toBeCloseTo(5, 0);

      detachTable(outer);
    },
  );

  it.each(["row", "column"] as const)(
    "lets a nested %s line that lies on the outline, because the track after it is 0px, be dragged back",
    (type) => {
      // The first track fills the whole cell and the second is drawn 0px, so the
      // line between them lies on the nested table's outline, at 200.
      const { outer, inner, firstChild } = layOutNestedPair(type, "100px,fill", 100);
      expect(firstTrackPx(inner, type)).toBe(100);

      pressLine(type, 200, firstChild);
      moveAlong(type, 148);
      mouseUp();

      // The nested table's first track shrank by the 50px the pointer moved; the
      // outer table, which owns the outline, is untouched.
      expect(firstTrackPx(inner, type)).toBeCloseTo(50, 0);
      expect(outer.getAttribute("data-column-widths")).toBe("100px,100px");
      expect(outer.getAttribute("data-row-heights")).toBe("hug");

      detachTable(outer);
    },
  );

  it("ends an in-flight drag when the table is detached", () => {
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    expect(document.body.style.cursor).toBe("ew-resize");

    detachTable(table);
    expect(document.body.style.cursor).toBe("default");

    // Re-attaching must not resume the abandoned drag.
    const widthsAfterDetach = table.getAttribute("data-column-widths");
    attachTable(table);
    moveDocument(400, 300);
    expect(table.getAttribute("data-column-widths")).toBe(widthsAfterDetach);

    detachTable(table);
  });

  it("commits one undoable history entry per column drag and undo restores the original", () => {
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(238, 120); // 40px: well past the 3px movement threshold
    mouseUp();

    expect(parseFloat(columnWidths(table)[0])).toBeCloseTo(140, 1);
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Resize Column");
    // The width the drag settled on lives in the entry's detail.
    expect(lastHistoryDetail()).toMatch(/^column 1 to 1[34][0-9](\.[0-9])?px$/);

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(columnWidths(table)[0]).toBe("100px");
    // Exactly one entry was committed for the whole drag.
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("commits nothing for a sub-3px wiggle", () => {
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(200, 120); // 2px: below the movement threshold
    mouseUp();

    expect(tableHistoryManager.canUndo(table)).toBe(false);
    expect(document.body.style.cursor).toBe("default"); // latch released anyway

    detachTable(table);
  });

  it("clamps a column drag at the 50px minimum width", () => {
    const table = makeTable("100px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(0, 120); // drag far leftward, way past the minimum

    expect(columnWidths(table)[0]).toBe("50px");

    mouseUp();
    detachTable(table);
  });

  it("commits a row drag as an mm height, undoable back to the original", () => {
    const table = makeTable("hug,hug", "50px,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement; // row 0 is y=100..150

    mouseDownAt(child, 140, 148); // bottom edge of row 0
    moveDocument(140, 168); // +20px
    mouseUp();

    const heights = rowHeights(table);
    // Rows are stored in mm: 50px + 20px = 70px ≈ 18.5mm.
    expect(heights[0]).toMatch(/^[0-9]+(\.[0-9])?mm$/);
    expect(parseFloat(heights[0])).toBeCloseTo(pxToMm(70), 1);
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Resize Row");
    expect(lastHistoryDetail()).toMatch(/^row 1 to [0-9]+(\.[0-9])?mm$/);

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(rowHeights(table)[0]).toBe("50px");

    detachTable(table);
  });

  it("double-click on a row edge auto-sizes the row to 'hug', undoably", () => {
    const table = makeTable("hug,hug", "40px,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 140, clientY: 148, bubbles: true }),
    );

    expect(rowHeights(table)[0]).toBe("hug");
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Auto-size Row");
    expect(lastHistoryDetail()).toBe("row 1 to hug its contents");

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(rowHeights(table)[0]).toBe("40px");

    detachTable(table);
  });

  it("double-click on a column edge auto-sizes the column to 'hug', undoably", () => {
    const table = makeTable("120px,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 198, clientY: 120, bubbles: true }),
    );

    expect(columnWidths(table)[0]).toBe("hug");
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Auto-size Column");
    expect(lastHistoryDetail()).toBe("column 1 to hug its contents");

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect(columnWidths(table)[0]).toBe("120px");

    detachTable(table);
  });

  it("moves a line with the pointer even when the table sits centered in a flex parent", () => {
    document.body.innerHTML = `
      <div style="display: flex; justify-content: center;">
        <div class="bloom-table" data-column-widths="100px,hug" data-row-heights="hug,hug">
          <div class="bloom-cell"><div contenteditable>1</div></div>
          <div class="bloom-cell"><div contenteditable>2</div></div>
          <div class="bloom-cell"><div contenteditable>3</div></div>
          <div class="bloom-cell"><div contenteditable>4</div></div>
        </div>
      </div>`;
    const table = document.querySelector(".bloom-table") as HTMLElement;
    attachTable(table);
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(218, 120); // +20px of mouse travel

    // The table fills its parent, so centering never moves it: 100px + 20px.
    // (A nested table's host cell is such a parent.)
    expect(parseFloat(columnWidths(table)[0])).toBeCloseTo(120, 1);

    mouseUp();
    detachTable(table);
  });

  it("does not log to the console while previewing a row resize", () => {
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      mouseDownAt(child, 140, 148); // bottom edge of the first row (rect 100..150)
      moveDocument(140, 160);
      moveDocument(140, 170);
      expect(log).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      info.mockRestore();
      mouseUp();
      detachTable(table);
    }
  });
});

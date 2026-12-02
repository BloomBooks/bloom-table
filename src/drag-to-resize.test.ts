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

  it("starts a column drag from the column's real width when it is given in mm", () => {
    const table = makeTable("40mm,hug", "hug,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    mouseDownAt(child, 198, 120);
    moveDocument(208, 120);

    // 40mm is ~151.2px, so a 10px drag lands near 161px - not 60px, which is
    // what a px-only parse plus a 50px fallback used to produce.
    const width = parseFloat(columnWidths(table)[0]);
    expect(width).toBeGreaterThan(155);
    expect(width).toBeLessThan(167);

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

  it("offers no resize at the table's outline: the last column's right edge or the last row's bottom", () => {
    const table = makeTable("100px,100px", "40px,40px");
    const cells = layOutGrid(table);
    const bottomRight = cells[3].firstElementChild as HTMLElement; // rect 200..300 x 150..200

    // Hovering the right edge, the bottom edge and the corner shows no resize cursor or line.
    for (const [x, y] of [
      [298, 170],
      [240, 198],
      [298, 198],
    ]) {
      bottomRight.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
      expect(bottomRight.style.cursor).toBe("");
      expect(boundaryHighlight()?.style.display ?? "none").toBe("none");
    }

    // Pressing and dragging there changes nothing.
    mouseDownAt(bottomRight, 298, 198);
    moveDocument(338, 238);
    mouseUp();
    expect(table.getAttribute("data-column-widths")).toBe("100px,100px");
    expect(table.getAttribute("data-row-heights")).toBe("40px,40px");

    // Nor does a double-click, which would otherwise make the track hug its content.
    bottomRight.dispatchEvent(new MouseEvent("dblclick", { clientX: 298, clientY: 198, bubbles: true }));
    expect(table.getAttribute("data-column-widths")).toBe("100px,100px");
    expect(table.getAttribute("data-row-heights")).toBe("40px,40px");
    expect(tableHistoryManager.canUndo(table)).toBe(false);

    detachTable(table);
  });

  it("lets the last row be resized when the rows end short of the table's bottom", () => {
    // Rows that hug their text leave empty table below them. Their last line is
    // then inside the table, not its outline, so it can still be dragged.
    const table = makeTable("hug,hug", "hug,hug");
    const cells = layOutGrid(table);
    stubRect(table, 100, 100, 300, 260); // 60px of empty table below row 1
    const child = cells[2].firstElementChild as HTMLElement; // row 1 is y=150..200

    mouseDownAt(child, 140, 198);
    moveDocument(140, 218);
    mouseUp();

    const heights = (table.getAttribute("data-row-heights") || "").split(",");
    expect(heights[0]).toBe("hug");
    expect(heights[1]).toMatch(/^[0-9]+(\.[0-9])?mm$/);
    // The row was measured at its 50px when the drag began, and grew by 20px.
    expect(parseFloat(heights[1])).toBeCloseTo(70 * (25.4 / 96), 1);

    detachTable(table);
  });

  // An outer table of two 100px columns and one row, at 100..300 x 100..150,
  // whose first cell (100..200) holds a nested table of two columns. The nested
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
    stubRect(outer, 100, 100, 300, 150);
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
    // bottom (its outline) is the boundary between the outer rows. At the foot
    // of the nested table's column divider a press is near both edges; the
    // nested divider, the nearer line of the two tables, wins.
    const { outer, inner } = layOutNestedInHost(0);
    outer.setAttribute("data-row-heights", "hug,hug");
    outer.insertAdjacentHTML(
      "beforeend",
      `<div class="bloom-cell"><div contenteditable>3</div></div>
       <div class="bloom-cell"><div contenteditable>4</div></div>`,
    );
    stubRect(outer, 100, 100, 300, 200);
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

    // Its bottom edge is the outer table's bottom too (one row), so nothing resizes there.
    mouseDownAt(innerLastChild, 170, 148);
    moveDocument(170, 178);
    mouseUp();
    expect(outer.getAttribute("data-row-heights")).toBe("hug");
    expect(inner.getAttribute("data-row-heights")).toBe("hug");

    detachTable(outer);
  });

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
    const table = makeTable("hug,hug", "30px,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement; // row 0 is y=100..150

    mouseDownAt(child, 140, 148); // bottom edge of row 0
    moveDocument(140, 168); // +20px
    mouseUp();

    const heights = (table.getAttribute("data-row-heights") || "").split(",");
    // Rows are stored in mm: 30px + 20px = 50px ≈ 13.2mm.
    expect(heights[0]).toMatch(/^[0-9]+(\.[0-9])?mm$/);
    expect(parseFloat(heights[0])).toBeCloseTo(50 * (25.4 / 96), 1);
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Resize Row");
    expect(lastHistoryDetail()).toMatch(/^row 1 to [0-9]+(\.[0-9])?mm$/);

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect((table.getAttribute("data-row-heights") || "").split(",")[0]).toBe("30px");

    detachTable(table);
  });

  it("double-click on a row edge auto-sizes the row to 'hug', undoably", () => {
    const table = makeTable("hug,hug", "40px,hug");
    const cells = layOutGrid(table);
    const child = cells[0].firstElementChild as HTMLElement;

    child.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 140, clientY: 148, bubbles: true }),
    );

    expect((table.getAttribute("data-row-heights") || "").split(",")[0]).toBe("hug");
    expect(tableHistoryManager.getLastOperationLabel()).toBe("Auto-size Row");
    expect(lastHistoryDetail()).toBe("row 1 to hug its contents");

    expect(tableHistoryManager.undo(table)).toBe(true);
    expect((table.getAttribute("data-row-heights") || "").split(",")[0]).toBe("40px");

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

  it("doubles the drag delta when the table sits centered in a flex parent", () => {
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

    // Centering makes the dragged divider move at half the mouse speed, so the
    // delta is doubled to compensate: 100px + 2*20px.
    expect(parseFloat(columnWidths(table)[0])).toBeCloseTo(140, 1);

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

import { test, expect, type Page } from "@playwright/test";

// Inserting a row or column copies the size of the one it is inserted beside.
// When that one is fixed, the fixed lines can add up to more than the table.
// They must then shrink so that the fill line after them keeps its floor: a
// fill line given nothing still has cells as wide as their padding and border,
// and those stuck out past the table's edge (BL-17166). The rule lives in
// buildTrackTemplate in src/table-renderer.ts.

type Axis = "column" | "row";

/** Insert a copy of the first line of `axis` after it, and lay the table out again. */
async function insertCopyOfFirstLine(page: Page, axis: Axis) {
  await page.evaluate(async (which) => {
    const structure = await import("/src/structure.ts");
    const renderer = await import("/src/table-renderer.ts");
    const table = document.getElementById("table") as HTMLElement;
    if (which === "column") structure.addColumnAt(table, 1, true, 0);
    else structure.addRowAt(table, 1, true, 0);
    renderer.render(table);
  }, axis);
}

/** The table's far edge along `axis`, and the far edge and size of each cell. */
async function measure(page: Page, axis: Axis) {
  return page.evaluate((which) => {
    const table = document.getElementById("table") as HTMLElement;
    const cells = Array.from(table.querySelectorAll(":scope > .bloom-cell")) as HTMLElement[];
    const far = (r: DOMRect) => (which === "column" ? r.right : r.bottom);
    const size = (r: DOMRect) => (which === "column" ? r.width : r.height);
    return {
      sizes: table.getAttribute(which === "column" ? "data-column-widths" : "data-row-heights"),
      tableEdge: far(table.getBoundingClientRect()),
      cellEdges: cells.map((c) => far(c.getBoundingClientRect())),
      lastCellSize: size(cells[cells.length - 1].getBoundingClientRect()),
    };
  }, axis);
}

for (const axis of ["column", "row"] as Axis[]) {
  test(`a ${axis} inserted beside a fixed ${axis} keeps the table inside its box`, async ({
    page,
  }) => {
    await page.goto("/demo/ui-harness.html?fixture=insert-beside-fixed");
    await page.waitForSelector("#table");

    const before = await measure(page, axis);
    for (const edge of before.cellEdges)
      expect(edge, "Before the insertion, every cell should be inside the table.").toBeLessThanOrEqual(
        before.tableEdge + 0.5,
      );

    await insertCopyOfFirstLine(page, axis);
    const after = await measure(page, axis);
    const fixedSize = axis === "column" ? "250px" : "150px";
    expect(
      after.sizes,
      "The new line should have copied the fixed size of the line it was inserted beside.",
    ).toBe(`${fixedSize},${fixedSize},fill`);
    for (const edge of after.cellEdges)
      expect(
        edge,
        `A cell's far edge (${Math.round(edge)}) should not be past the table's own ` +
          `(${Math.round(after.tableEdge)}).`,
      ).toBeLessThanOrEqual(after.tableEdge + 0.5);
    expect(
      Math.round(after.lastCellSize),
      "The fill line after the fixed ones should keep its floor.",
    ).toBe(axis === "column" ? 60 : 20);
  });
}

test("a fill column's floor leaves room for a fixed column's cell in a narrow table", async ({
  page,
}) => {
  await page.goto("/demo/ui-harness.html?fixture=insert-beside-fixed");
  await page.waitForSelector("#narrow-table");
  const result = await page.evaluate(() => {
    const table = document.getElementById("narrow-table") as HTMLElement;
    const cells = Array.from(table.querySelectorAll(":scope > .bloom-cell")) as HTMLElement[];
    return {
      tableWidth: table.getBoundingClientRect().width,
      tableRight: table.getBoundingClientRect().right,
      cellRights: cells.map((c) => c.getBoundingClientRect().right),
      cellWidths: cells.map((c) => c.getBoundingClientRect().width),
    };
  });
  expect(Math.round(result.tableWidth), "The table should be as wide as its 70px host.").toBe(70);
  for (const right of result.cellRights)
    expect(
      right,
      `A cell's right edge (${Math.round(right)}) should not be past the table's own ` +
        `(${Math.round(result.tableRight)}).`,
    ).toBeLessThanOrEqual(result.tableRight + 0.5);
  expect(
    result.cellWidths.map(Math.round),
    "With too little room for the 60px floor, the two columns should share the table equally.",
  ).toEqual([35, 35]);
});

test("a short fixed row keeps its size when the fixed rows over-fill a short table", async ({
  page,
}) => {
  await page.goto("/demo/ui-harness.html?fixture=insert-beside-fixed");
  await page.waitForSelector("#short-table");
  const result = await page.evaluate(() => {
    const table = document.getElementById("short-table") as HTMLElement;
    const cells = Array.from(table.querySelectorAll(":scope > .bloom-cell")) as HTMLElement[];
    return {
      tableHeight: table.getBoundingClientRect().height,
      tableBottom: table.getBoundingClientRect().bottom,
      cellBottoms: cells.map((c) => c.getBoundingClientRect().bottom),
      cellHeights: cells.map((c) => c.getBoundingClientRect().height),
    };
  });
  expect(Math.round(result.tableHeight), "The table should be as tall as its 100px host.").toBe(
    100,
  );
  for (const bottom of result.cellBottoms)
    expect(
      bottom,
      `A cell's bottom edge (${Math.round(bottom)}) should not be past the table's own ` +
        `(${Math.round(result.tableBottom)}).`,
    ).toBeLessThanOrEqual(result.tableBottom + 0.5);
  expect(
    Math.round(result.cellHeights[3]),
    "The 20px row is no bigger than the floor, so it should keep its whole size.",
  ).toBe(20);
  expect(
    result.cellHeights[0],
    "The 44px rows should have shrunk to share what the floors leave.",
  ).toBeLessThan(44);
});

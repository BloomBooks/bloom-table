import { test, expect, type Page } from "@playwright/test";

// A fixed row's size is one a person dragged it to, and a drag allows a size
// only when the fixed rows fit beside the floors of the "fill" and "hug" rows.
// So while they fit, a fixed row keeps its whole size, even beside a "hug" row
// whose text wants more than its floor. When they no longer fit, each fixed row
// keeps its own floor, so that no cell sticks out of the table (BL-17166). The
// rule lives in buildTrackTemplate in src/table-renderer.ts.

/** The table's bottom edge, and each cell's bottom edge and height. */
async function measure(page: Page, tableId: string) {
  return page.evaluate((id) => {
    const table = document.getElementById(id) as HTMLElement;
    const cells = Array.from(table.querySelectorAll(":scope > .bloom-cell")) as HTMLElement[];
    return {
      tableHeight: table.getBoundingClientRect().height,
      tableBottom: table.getBoundingClientRect().bottom,
      cellBottoms: cells.map((c) => c.getBoundingClientRect().bottom),
      cellHeights: cells.map((c) => c.getBoundingClientRect().height),
      hugContentHeight: cells[2].scrollHeight,
    };
  }, tableId);
}

test("fixed rows that fit keep their whole size beside a hug row with more text than its floor", async ({
  page,
}) => {
  await page.goto("/demo/ui-harness.html?fixture=fixed-beside-hug");
  await page.waitForSelector("#fits-table");
  const result = await measure(page, "fits-table");
  expect(Math.round(result.tableHeight), "The table should be as tall as its 200px host.").toBe(
    200,
  );
  expect(
    result.hugContentHeight,
    "Sanity check: the hug row's three lines should want more than its 20px floor.",
  ).toBeGreaterThan(40);
  expect(
    result.cellHeights.slice(0, 2).map(Math.round),
    "The fixed rows fit beside the hug row's floor, so they should keep 150px and 30px.",
  ).toEqual([150, 30]);
  for (const bottom of result.cellBottoms)
    expect(
      bottom,
      `A cell's bottom edge (${Math.round(bottom)}) should not be past the table's own ` +
        `(${Math.round(result.tableBottom)}).`,
    ).toBeLessThanOrEqual(result.tableBottom + 0.5);
});

test("fixed rows that over-fill a table each keep their floor", async ({ page }) => {
  await page.goto("/demo/ui-harness.html?fixture=fixed-beside-hug");
  await page.waitForSelector("#over-table");
  const result = await measure(page, "over-table");
  expect(Math.round(result.tableHeight), "The table should be as tall as its 100px host.").toBe(
    100,
  );
  for (const bottom of result.cellBottoms)
    expect(
      bottom,
      `A cell's bottom edge (${Math.round(bottom)}) should not be past the table's own ` +
        `(${Math.round(result.tableBottom)}).`,
    ).toBeLessThanOrEqual(result.tableBottom + 0.5);
  for (const height of result.cellHeights)
    expect(
      Math.round(height),
      "Every row should keep at least its 20px floor.",
    ).toBeGreaterThanOrEqual(20);
  expect(
    result.cellHeights[0],
    "The 150px row should have shrunk more than the 30px one, keeping them in proportion above their floors.",
  ).toBeGreaterThan(result.cellHeights[1] * 2);
});

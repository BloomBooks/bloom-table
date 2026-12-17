import { test, expect, type Page } from "@playwright/test";

// The column pill sits above the selected column. A host such as Bloom can show
// a table whose top edge is the top edge of the window (an ebook page has no top
// margin), and then there is no room above the column: the pill must still be
// inside the window, where a person can click it to open the column menu.

async function openPageEdgeFixture(page: Page) {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto("/demo/ui-harness.html?fixture=page-edge");
  await page.waitForSelector("#edge-table");
}

async function selectFirstCell(page: Page) {
  await page.locator("#edge-table > .bloom-cell:nth-child(1) [contenteditable]").click();
  const pill = page.locator('[data-btable-menu-pill="column"]');
  await expect(pill).toBeVisible();
  return pill;
}

test("the column pill of a table at the top of the window is inside the window and opens its menu", async ({
  page,
}) => {
  await openPageEdgeFixture(page);
  // Move the page, and so the table, up to the window's top edge, as Bloom's
  // page frame shows a page that has no top margin.
  await page.evaluate(() => {
    const pageEl = document.getElementById("edge-page")!;
    pageEl.style.position = "relative";
    pageEl.style.top = `${-pageEl.getBoundingClientRect().top}px`;
  });
  const tableBox = (await page.locator("#edge-table").boundingBox())!;
  expect(tableBox.y, "the table should start at the window's top edge").toBe(0);

  const pill = await selectFirstCell(page);
  const box = (await pill.boundingBox())!;
  expect(
    box.y,
    `the column pill is at y ${Math.round(box.y)} to ${Math.round(box.y + box.height)}, ` +
      "so part of it is above the window",
  ).toBeGreaterThanOrEqual(0);

  await pill.click();
  await expect(page.locator('[data-btable-menu="column"]')).toBeVisible();
});

test("the column pill of a table with room above it stays above the column", async ({ page }) => {
  await openPageEdgeFixture(page);
  const tableTop = (await page.locator("#edge-table").boundingBox())!.y;
  expect(tableTop, "the harness should leave room above the table for the pill").toBeGreaterThan(30);

  const pill = await selectFirstCell(page);
  const box = (await pill.boundingBox())!;
  expect(
    box.y + box.height,
    `with room above the table, the column pill should end above the table's top edge (${Math.round(tableTop)})`,
  ).toBeLessThanOrEqual(tableTop);
});

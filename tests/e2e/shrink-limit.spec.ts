import { test, expect, type Page } from "@playwright/test";
import { waitForTestHooks } from "./utils/test-hooks";
import type { ShrinkLimit } from "../../src/table-model";

// data-shrink-limit chooses how wide a Shrink ("hug") column may get beside an
// Expand ("fill") column (BL-17485). Without it, a Shrink column holding a long
// paragraph takes the whole table and leaves the Expand column its 60px floor.
// Each table in the fixture is 400px wide; see tests/e2e/fixtures/shrink-limit.html.
// The rules live in cappedHugRule in src/table-renderer.ts, and in the
// min-width rule for such tables in src/bloom-table.css.

/** Set every fixture table to `limit`, render it, and return each table's two column widths. */
async function widthsUnder(page: Page, limit: ShrinkLimit): Promise<Record<string, number[]>> {
  return page.evaluate((limit) => {
    const result: Record<string, number[]> = {};
    for (const table of Array.from(document.querySelectorAll<HTMLElement>(".bloom-table"))) {
      window.bloomTableTestHooks!.setShrinkLimit(table, limit);
      window.bloomTableTestHooks!.render(table);
      const cells = Array.from(table.querySelectorAll<HTMLElement>(":scope > .bloom-cell"));
      result[table.id] = cells.map((c) => Math.round(c.getBoundingClientRect().width));
    }
    return result;
  }, limit);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/demo/ui-harness.html?fixture=shrink-limit");
  await page.waitForSelector("#hug-hug");
  await waitForTestHooks(page);
});

test("without a limit, a Shrink column with a paragraph leaves the Expand column its floor", async ({
  page,
}) => {
  const w = await widthsUnder(page, "content");
  expect(w["long-in-hug"][0], "The Expand column should be down to its 60px floor.").toBe(60);
  expect(w["long-long"][0], "With the same text in both, the Expand column should still lose.").toBe(60);
});

test("even-share caps a Shrink column at an even share and leaves short text alone", async ({
  page,
}) => {
  const w = await widthsUnder(page, "even-share");
  expect(w["long-in-hug"], "A long Shrink column should stop at half the table.").toEqual([200, 200]);
  expect(w["long-long"], "The same long text in both should split the table evenly.").toEqual([200, 200]);
  const content = await widthsUnder(page, "content");
  expect(
    w["short-short"],
    "Text that fits under the cap should lay out as it does without a limit.",
  ).toEqual(content["short-short"]);
});

test("half-share caps a Shrink column at half of the Expand column", async ({ page }) => {
  const w = await widthsUnder(page, "half-share");
  expect(Math.abs(w["long-in-hug"][1] - 400 / 3), "The Shrink column should get a third.").toBeLessThan(2);
  expect(Math.abs(w["long-in-hug"][0] - (2 * 400) / 3), "The Expand column should get two thirds.").toBeLessThan(2);
});

test("longest-word narrows a Shrink column to its longest word, even when its text would fit", async ({
  page,
}) => {
  const content = await widthsUnder(page, "content");
  const w = await widthsUnder(page, "longest-word");
  expect(
    w["short-short"][1],
    "'Total cost' should wrap, so the column is narrower than the text on one line.",
  ).toBeLessThan(content["short-short"][1]);
  expect(w["long-in-hug"][1], "The paragraph's column should be one word wide.").toBeLessThan(120);
});

test("longest-word fits the longest word even when the host lets lines break inside words", async ({
  page,
}) => {
  const w = await widthsUnder(page, "longest-word");
  const linesOfLongestWord = await page
    .locator("#longest-word")
    .evaluate((word) => word.getClientRects().length);
  expect(linesOfLongestWord, "The longest word should be on one line.").toBe(1);
  expect(
    w["host-breaks-anywhere"][1],
    "The column should be one word wide, not as wide as the text.",
  ).toBeLessThan(200);
});

test("longest-word breaks a word wider than its column in a table that is only being read", async ({
  page,
}) => {
  await widthsUnder(page, "longest-word");
  const { textWidth, cellWidth } = await page
    .locator("#read-only-long-word > .bloom-cell")
    .nth(1)
    .evaluate((cell) => ({
      textWidth: cell.firstElementChild!.getBoundingClientRect().width,
      cellWidth: cell.getBoundingClientRect().width,
    }));
  expect(textWidth, "The text should stay inside its cell.").toBeLessThanOrEqual(cellWidth);
});

test("longest-word keeps an empty Shrink column at its floor", async ({ page }) => {
  const w = await widthsUnder(page, "longest-word");
  expect(w["empty-hug"][1], "An empty Shrink column should keep the 60px floor.").toBeGreaterThanOrEqual(60);
});

for (const limit of ["even-share", "half-share", "longest-word"] as const) {
  test(`${limit} keeps a word wider than the table from pushing the columns past its edge`, async ({
    page,
  }) => {
    const w = await widthsUnder(page, limit);
    expect(
      w["long-word"][0] + w["long-word"][1],
      "The two columns together should be no wider than the 400px table.",
    ).toBeLessThanOrEqual(400);
  });

  test(`${limit} leaves two Shrink columns as they are without a limit`, async ({ page }) => {
    const content = await widthsUnder(page, "content");
    const w = await widthsUnder(page, limit);
    expect(
      w["hug-hug"],
      "With no Expand column there is nothing to protect, so nothing should change.",
    ).toEqual(content["hug-hug"]);
  });
}

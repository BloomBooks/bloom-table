import { test, expect, type Page } from "@playwright/test";

// The library puts a table's controls on the body, where they compete with whatever the host puts
// there: its dialogs, menus and toolbars. A host sets --btable-overlay-z-index to put the controls
// below its own UI. Unset, the controls are drawn above everything, as they always were. A menu
// that the user opens from a pill is not a control, and stays above the host's UI either way.

const kRowPill = '[data-btable-menu-pill="row"]';
const kHostBoxId = "host-box";
// The value that the "set" tests give --btable-overlay-z-index.
const kHostValue = 500;

async function showRowPill(page: Page) {
  await page.locator("#merged-right > .bloom-cell:nth-child(1) [contenteditable]").click();
  await expect(page.locator(kRowPill)).toBeVisible();
}

// The outline of the row that the row pill acts on, which shows while the pointer is on the pill.
// Highlights like it take no pointer events, so their place in the stacking order is read from
// their computed z-index rather than from what a click would hit.
const kRowHighlight = '[data-table-overlay="pill-target-preview"]';

async function rowHighlightZIndex(page: Page): Promise<string> {
  await showRowPill(page);
  await page.locator(kRowPill).hover();
  await expect(page.locator(kRowHighlight)).toBeVisible();
  return page.locator(kRowHighlight).evaluate((el) => getComputedStyle(el).zIndex);
}

// A fixed box of the host's, with the given z-index, laid over the middle of `selector`, in place
// of any box that an earlier call laid.
async function coverWithHostBox(page: Page, selector: string, zIndex: number) {
  await page.evaluate(
    ({ selector, zIndex, id }) => {
      document.getElementById(id)?.remove();
      const r = document.querySelector(selector)!.getBoundingClientRect();
      const box = document.createElement("div");
      box.id = id;
      Object.assign(box.style, {
        position: "fixed",
        left: `${r.left + r.width / 2 - 20}px`,
        top: `${r.top + r.height / 2 - 20}px`,
        width: "40px",
        height: "40px",
        background: "rgba(255, 0, 0, 0.5)",
        zIndex: String(zIndex),
      });
      document.body.appendChild(box);
    },
    { selector, zIndex, id: kHostBoxId },
  );
}

// What is drawn topmost at the middle of `selector`: "control" when it is that element (or inside
// it), "host" for the host's box, or the tag of whatever else is there.
async function topmostAt(page: Page, selector: string): Promise<string> {
  return page.evaluate(({ selector, id }) => {
    const el = document.querySelector(selector)!;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit) return "nothing";
    if (el.contains(hit)) return "control";
    if (hit.id === id) return "host";
    return hit.tagName;
  }, { selector, id: kHostBoxId });
}

test.describe("where a host puts the table's controls in the stacking order", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto("/demo/ui-harness.html?fixture=merged-cells");
    await page.waitForSelector("#merged-right");
  });

  test("unset, the controls are drawn above the host's UI", async ({ page }) => {
    await showRowPill(page);
    await coverWithHostBox(page, kRowPill, 100000);
    expect(await topmostAt(page, kRowPill), "what is drawn at the row pill").toBe("control");
  });

  test("unset, the highlights sit just below the controls, at the top", async ({ page }) => {
    expect(await rowHighlightZIndex(page), "the row highlight's z-index").toBe("2147483646");
  });

  test.describe("with the variable set", () => {
    test.beforeEach(async ({ page }) => {
      await page.evaluate(
        (value) => document.body.style.setProperty("--btable-overlay-z-index", String(value)),
        kHostValue,
      );
    });

    test("set, the controls go below the host's UI and stay above the page under them", async ({
      page,
    }) => {
      await showRowPill(page);
      await coverWithHostBox(page, kRowPill, kHostValue + 1);
      expect(
        await topmostAt(page, kRowPill),
        "what is drawn at the row pill, under a box of the host's one above the controls' value",
      ).toBe("host");

      await coverWithHostBox(page, kRowPill, kHostValue - 1);
      expect(
        await topmostAt(page, kRowPill),
        "what is drawn at the row pill, over a box of the host's one below the controls' value",
      ).toBe("control");
    });

    test("set, the highlights sit just below the controls' value", async ({ page }) => {
      expect(await rowHighlightZIndex(page), "the row highlight's z-index").toBe(
        String(kHostValue - 1),
      );
    });

    test("set, a menu opened from a pill is still drawn above the host's UI", async ({ page }) => {
      await showRowPill(page);
      await page.locator(kRowPill).click();
      const menu = "[data-btable-menu]";
      await expect(page.locator(menu)).toBeVisible();
      await coverWithHostBox(page, menu, 100000);
      expect(await topmostAt(page, menu), "what is drawn at the open row menu").toBe("control");
    });
  });
});

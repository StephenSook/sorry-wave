import { expect, test } from "@playwright/test";
import { openCorner, removeSaved, save, TEXT, typeAndDraw, WEST_ON_ROOSEVELT } from "./loop-page";

// On a 390 x 844 phone the drawing sits above the panel. When the words leave the street open,
// the question appears in the panel and its answers are buttons on the drawing. Both must be on
// screen at once, with focus on a street, or the judge steps stall at step 3. The one save is in
// a judge room, off the public count, and is removed after.

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("after Draw it, the question and its street buttons are on screen together", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  const question = page.getByRole("status").filter({ hasText: "Which way were they coming?" });
  await expect(question).toBeVisible();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeInViewport({ ratio: 1 });
  await expect(question).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeFocused();
});

test("Tap it brings the street buttons on screen too", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Tap it" }).click();
  await expect(page.getByText("Tap the street they came along.")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeInViewport({
    ratio: 1,
  });
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeFocused();
});

test("after Save, focus moves to the line that says what landed", async ({ page }) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await save(page, false);
  try {
    await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
    // The Save button went away with its sheet; focus must not fall to the page (WCAG 2.4.3).
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("role") ?? "body"))
      .toBe("status");
    await expect(page.locator(":focus")).not.toBeEmpty();
  } finally {
    await removeSaved(page);
  }
});

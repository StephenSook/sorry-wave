import { expect, test } from "@playwright/test";
import { openCorner, removeSaved, save, TEXT, typeAndDraw, WEST_ON_ROOSEVELT } from "./loop-page";

// On a 390 x 844 phone the drawing sits above the panel. When the words leave the street open,
// the question appears in the panel and its answers are buttons on the drawing. Both must be on
// screen at once, with focus on a street, or the judge steps stall at step 3. Each later step
// takes focus too, so the loop works from a keyboard. The one save is in a judge room, off the
// public count, and is removed after.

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

test("a second pick takes focus again: Tap it after an open question", async ({ page }) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeFocused();
  await page.getByRole("button", { name: "Tap it" }).click();
  await expect(page.getByText("Tap the street they came along.")).toBeVisible();
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeFocused();
});

test("a street pick never takes focus from the typing box", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Type it" }).click();
  const box = page.getByRole("textbox", { name: "Type what happened" });
  await box.focus();
  // Opens the pick the way words arriving from the mic would: with focus left where it is.
  await page.getByRole("button", { name: "Tap it" }).dispatchEvent("click");
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeVisible();
  await expect(box).toBeFocused();
});

test("from the keyboard: a street, then a turn, then the words to check", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Tap it" }).click();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).focus();
  await page.keyboard.press("Enter");
  const turns = page.getByRole("group", { name: "Which way did they go?" });
  await expect(turns.getByRole("button").and(page.locator(":enabled")).first()).toBeFocused();

  // Words that leave the street open, a street by keyboard, then the sheet to check them.
  await typeAndDraw(page, TEXT);
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Check your words" })).toBeFocused();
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
    const landed = page.getByRole("status").filter({ hasText: /Same way as \d+|First/i });
    await expect(landed).toBeFocused();
  } finally {
    await removeSaved(page);
  }
});

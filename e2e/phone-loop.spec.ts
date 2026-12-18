import { expect, test } from "@playwright/test";
import { openCorner, TEXT, typeAndDraw, WEST_ON_ROOSEVELT } from "./loop-page";

// On a 390 x 844 phone the drawing sits above the panel. When the words leave the street open,
// the question appears in the panel and its answers are buttons on the drawing. Both must be on
// screen at once, with focus on a street, or the judge steps stall at step 3. Nothing is saved.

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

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

test("the street buttons never take focus from the typing box", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Type it" }).click();
  const box = page.getByRole("textbox", { name: "Type what happened" });
  await box.focus();
  // Opens the street step without moving focus, so the box still has it when the buttons come.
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
  const turn = turns.getByRole("button").and(page.locator(":enabled")).first();
  await expect(turn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Check your words" })).toBeFocused();
});

test("from the keyboard: words that leave the street open, a street, then the words to check", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Check your words" })).toBeFocused();
});

test("street buttons that come late leave focus where the person moved it", async ({ page }) => {
  // The drawing's geometry fails once, so Tap it waits for a retry, which is held here.
  let loads = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\.wasm(?:\?|$)/, async (route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    if (++loads === 1) return route.fulfill({ status: 503, body: "" });
    await held;
    await route.continue();
  });
  await page.goto("/c/chi-halsted-roosevelt?nointro");
  await expect.poll(() => loads).toBe(1);
  await page.getByRole("button", { name: "Tap it" }).click();
  await expect.poll(() => loads).toBe(2);
  // Meanwhile the person moves on, as to the mic button.
  const elsewhere = page.getByRole("link", { name: "Proof" });
  await elsewhere.focus();
  release();
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeVisible();
  // Let React's effects for the new step run before the check, so "not taken" is not "not yet".
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  await expect(elsewhere).toBeFocused();
});

test("a typed telling drawn before the drawing loads leaves focus where the person moved it", async ({
  page,
}) => {
  // As above, the geometry fails once and its retry is held, here behind Draw it.
  let loads = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\.wasm(?:\?|$)/, async (route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    if (++loads === 1) return route.fulfill({ status: 503, body: "" });
    await held;
    await route.continue();
  });
  await page.goto("/c/chi-halsted-roosevelt?nointro");
  await expect.poll(() => loads).toBe(1);
  await page.getByRole("button", { name: "Type it" }).click();
  await page.getByRole("textbox", { name: "Type what happened" }).fill(TEXT);
  await page.getByRole("button", { name: "Draw it" }).click();
  await expect.poll(() => loads).toBe(2);
  const elsewhere = page.getByRole("link", { name: "Proof" });
  await elsewhere.focus();
  release();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
  // Let React's effects for the new step run before the check, so "not taken" is not "not yet".
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  await expect(elsewhere).toBeFocused();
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

test("before Save, the arrow, the match line and the card's heading are on screen together", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeFocused();
  // The moment to see: the arrow on the lit records, with how many went the same way.
  const match = page.getByRole("status").filter({ hasText: /Same way as \d+ on file|First here/ });
  await expect(match).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("voice-arrow")).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole("heading", { name: "Check your words" })).toBeInViewport({
    ratio: 1,
  });
  // Nothing was saved; Don't save leaves nothing behind.
  await card.getByRole("button", { name: "Don't save" }).click();
  await expect(match).toHaveCount(0);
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

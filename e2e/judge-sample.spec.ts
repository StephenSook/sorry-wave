import { expect, test } from "@playwright/test";
import { openCorner, TEXT, WEST_ON_ROOSEVELT } from "./loop-page";
import { canvas, stubHistory } from "./machine-page";

const CHIP = `Use the sample: ${TEXT}`;

test("in the judge room, the sample fills the typed box in one press and draws to the street question", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Type it" }).click();
  // What sits under the chip must not move when the chip is used.
  const below = page.getByRole("button", { name: "Leave judge room", exact: true });
  // Measured on the page, not the viewport: the click and the focus may scroll.
  const top = () => below.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const before = await top();
  await page.getByRole("button", { name: CHIP }).click();
  const box = page.getByRole("textbox", { name: "Type what happened" });
  await expect(box).toHaveValue(TEXT);
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0);
  expect(await top()).toBe(before);
  await page.getByRole("button", { name: "Draw it" }).click();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
});

test("in the judge room, Try the sample fills the box and draws in one tap", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Try the sample" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toHaveValue(TEXT);
  await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "draft");
  // The step it opens takes focus: the street to choose, not the box.
  await expect(page.getByTestId("leg-picker").locator("button:focus")).toHaveCount(1);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Don't save" }).click();
});

test("from the years view, Try the sample brings the drawing back with focus on a street", async ({
  page,
}) => {
  await stubHistory(page);
  await openCorner(page, "&judge");
  await page.getByTestId("stage").getByRole("radio", { name: "Years" }).check();
  await expect(canvas(page)).toBeVisible();
  await page.getByRole("button", { name: "Try the sample" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Now" })).toBeChecked();
  // The street buttons opened while the drawing was hidden; focus still reaches them.
  await expect(page.getByTestId("leg-picker").locator("button:focus")).toHaveCount(1);
});

test("the public corner offers no sample", async ({ page }) => {
  await openCorner(page);
  await expect(page.getByRole("button", { name: "Try the sample" })).toHaveCount(0);
  await page.getByRole("button", { name: "Type it" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Use the sample/ })).toHaveCount(0);
});

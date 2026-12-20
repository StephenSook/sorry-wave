import { expect, test } from "@playwright/test";
import { openCorner, SAMPLE } from "./loop-page";
import { canvas, stubHistory } from "./machine-page";

const CHIP = `Use the sample: ${SAMPLE}`;

test("in the judge room, the sample fills the typed box in one press and draws it", async ({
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
  await expect(box).toHaveValue(SAMPLE);
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0);
  expect(await top()).toBe(before);
  await page.getByRole("button", { name: "Draw it" }).click();
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Don't save" }).click();
});

test("in the judge room, Try the sample draws from the west and opens Check your words in one tap", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Try the sample" }).click();
  // "Heading east" says which way the car came, so nothing asks for the street.
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("group", { name: "Kept" })).toHaveText(SAMPLE);
  await expect(page.getByTestId("leg-picker")).toHaveCount(0);
  const arrow = page.getByTestId("voice-arrow");
  await expect(arrow).toHaveAttribute("data-look", "solid");
  await expect(arrow).toHaveAttribute("data-from-leg", "roosevelt-w");
  // The step it opens takes focus: the card, not the box.
  await expect(card).toBeFocused();
  await card.getByRole("button", { name: "Don't save" }).click();
});

test("from the years view, Try the sample brings the drawing back with focus on the card", async ({
  page,
}) => {
  await stubHistory(page);
  await openCorner(page, "&judge");
  await page.getByTestId("stage").getByRole("radio", { name: "Years" }).check();
  await expect(canvas(page)).toBeVisible();
  await page.getByRole("button", { name: "Try the sample" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Now" })).toBeChecked();
  // The card opened while the drawing was hidden; focus still reaches it.
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeFocused();
  await card.getByRole("button", { name: "Don't save" }).click();
});

test("the public corner offers no sample", async ({ page }) => {
  await openCorner(page);
  await expect(page.getByRole("button", { name: "Try the sample" })).toHaveCount(0);
  await page.getByRole("button", { name: "Type it" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Use the sample/ })).toHaveCount(0);
});

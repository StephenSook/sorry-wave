import { expect, test } from "@playwright/test";
import { openCorner, TEXT, WEST_ON_ROOSEVELT } from "./loop-page";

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

test("the public corner offers no sample", async ({ page }) => {
  await openCorner(page);
  await page.getByRole("button", { name: "Type it" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Use the sample/ })).toHaveCount(0);
});

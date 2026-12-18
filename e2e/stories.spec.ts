import { expect, test } from "@playwright/test";
import { removeAccount, save, typeAndDraw } from "./loop-page";

// The stories page against the local backend, whose clerk runs in bypass mode
// (e2e/seed.setup.ts), so a story shown on the public corner is published at once. It saves at
// Chastain Rd x Frey Rd, where no other test counts public stories, and takes the story back
// at the end. The sentence is TEST DATA written for this test.
const GA = "ga-chastain-frey";
/** TEST DATA. Places on one approach only: from Chastain, turning right onto Frey. */
const TEXT =
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the " +
  "crosswalk because I couldn't see them.";

test("a story shown on the public corner is listed on Stories, and leaves when taken back", async ({
  page,
}) => {
  await page.goto(`/c/${GA}?nointro`);
  const loop = page.getByTestId("loop");
  await expect(loop).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  await typeAndDraw(page, TEXT);
  await save(page, true);
  await expect(loop).toHaveAttribute("data-account", /.+/, { timeout: 15_000 });
  const accountId = (await loop.getAttribute("data-account"))!;
  try {
    await page
      .getByRole("navigation", { name: "This corner" })
      .getByRole("link", { name: "Stories" })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Stories" })).toBeVisible();
    const story = page.locator(`[data-story="${accountId}"]`);
    await expect(story).toBeVisible({ timeout: 15_000 });
    await expect(story).toContainText("Coming from the east on Chastain Rd, turning right.");
    // SW_STORY_WORDS is not set on this backend, so the kept words stay back.
    await expect(story).not.toContainText("crosswalk");
    // Taken back, it leaves the list without a reload.
    expect(await removeAccount(page, accountId)).toBe(true);
    await expect(story).toHaveCount(0);
  } finally {
    await removeAccount(page, accountId).catch(() => false);
  }
});

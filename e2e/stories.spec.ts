import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { localConvex } from "./local-convex";
import { removeAccount, save, typeAndDraw } from "./loop-page";
import { CONVEX_URL } from "./urls";

// The stories page against the local backend, whose clerk runs in bypass mode
// (e2e/seed.setup.ts), so a story shown on the public corner is published at once. It saves at
// Chastain Rd x Frey Rd, where no other test counts public stories, and takes the story back
// at the end. The sentence is TEST DATA written for this test.
const GA = "ga-chastain-frey";
/** TEST DATA. Places on one approach only: from Chastain, turning right onto Frey. */
const TEXT =
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the " +
  "crosswalk because I couldn't see them.";

/**
 * What a paging cursor would show of a row if it carried it: the row's id, or its creation time
 * as decimal digits or as a float64 in either byte order, in the cursor's text or in its bytes
 * read as hex. The page promises the month, never a finer time.
 */
function cursorLeaks(cursor: string, row: { _id: string; _creationTime: number }): string[] {
  const bytes = /^(?:[0-9a-f]{2})+$/i.test(cursor) ? Buffer.from(cursor, "hex") : Buffer.alloc(0);
  const time = Buffer.alloc(8);
  const found: string[] = [];
  if (cursor.includes(row._id) || bytes.includes(Buffer.from(row._id))) found.push("id");
  if (cursor.includes(String(Math.floor(row._creationTime)))) found.push("time digits");
  time.writeDoubleBE(row._creationTime);
  if (bytes.includes(time)) found.push("time bytes, big-endian");
  time.writeDoubleLE(row._creationTime);
  if (bytes.includes(time)) found.push("time bytes, little-endian");
  return found;
}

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
    // The stories page never shows a story's words.
    await expect(story).not.toContainText("crosswalk");
    // The cursor the list pages with is sealed by the backend: it holds neither the story's id
    // nor its creation time. The check first proves it can fail on a cursor that does.
    const row = localConvex(["data", "accounts", "--limit", "100", "--format", "jsonLines"])
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { _id: string; _creationTime: number })
      .find((r) => r._id === accountId);
    expect(row).toBeDefined();
    const planted = Buffer.alloc(8);
    planted.writeDoubleLE(row!._creationTime);
    expect(cursorLeaks(`aa${planted.toString("hex")}bb`, row!)).toContain(
      "time bytes, little-endian",
    );
    expect(cursorLeaks(`${row!._id}:${row!._creationTime}`, row!)).toEqual(["id", "time digits"]);
    const { continueCursor } = await new ConvexHttpClient(CONVEX_URL).query(api.stories.list, {
      cornerSlug: GA,
      paginationOpts: { numItems: 1, cursor: null },
    });
    expect(continueCursor.length).toBeGreaterThan(0);
    expect(cursorLeaks(continueCursor, row!)).toEqual([]);
    // Taken back, it leaves the list without a reload.
    expect(await removeAccount(page, accountId)).toBe(true);
    await expect(story).toHaveCount(0);
  } finally {
    await removeAccount(page, accountId).catch(() => false);
  }
});

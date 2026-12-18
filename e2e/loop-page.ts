import { createHash } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { expect, type Page } from "@playwright/test";
import { CONVEX_URL } from "./urls";

// Drives the loop on a corner page the way a person does, and cleans up after it.
// Every sentence passed in is TEST DATA written for these tests.

export const CHI = "chi-halsted-roosevelt";
/** TEST DATA. Parses as a car from Roosevelt turning left onto Halsted (either approach). */
export const TEXT =
  "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
export const WEST_ON_ROOSEVELT = "From the west on Roosevelt Rd";

/** The report count in the count line ("7 near-miss reports from people." or "0 ... yet."). */
export async function neighbors(page: Page): Promise<number> {
  const text = (await page.getByTestId("count-line").textContent()) ?? "";
  const match = /(\d+) near-miss reports?\b/.exec(text);
  if (match === null) throw new Error(`no report count in "${text}"`);
  return Number(match[1]);
}

/** Waits until the count line shows a neighbor count, and returns it. */
export async function settledNeighbors(page: Page): Promise<number> {
  await expect
    .poll(() => neighbors(page).catch(() => -1), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(0);
  return neighbors(page);
}

export async function openCorner(page: Page, query = ""): Promise<void> {
  await page.goto(`/c/${CHI}?nointro${query}`);
  await expect(page.getByTestId("loop")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
}

/**
 * Waits for the scrub's idle warm-up ("bb:scrub-warm"). The scrub's patterns cost about 45 ms
 * to compile on a fast laptop, four times that on a slow runner, and the page compiles them in
 * idle slots after it loads. A person reading the corner gives it that time; a test typing at
 * once would put the compile inside the loop motions it times. Fails if the warm-up never runs.
 */
export async function waitForWarmScrub(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:scrub-warm").length), {
      timeout: 10_000,
    })
    .toBe(1);
}

/** Types a sentence and asks for its arrow; the typed box may already be open. */
export async function typeAndDraw(page: Page, text: string): Promise<void> {
  const box = page.getByRole("textbox", { name: "Type what happened" });
  if (!(await box.isVisible())) await page.getByRole("button", { name: "Type it" }).click();
  await box.fill(text);
  await page.getByRole("button", { name: "Draw it" }).click();
}

/** Saves from the consent step, on the public corner or not. */
export async function save(page: Page, publicCorner: boolean): Promise<void> {
  const sheet = page.getByRole("region", { name: "Check your words" });
  await expect(sheet).toBeVisible();
  const box = sheet.getByRole("checkbox", { name: "Show it on the public corner" });
  if (publicCorner) await box.check();
  else await box.uncheck();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
}

/** Removes the account this page saved, through accounts.removeMine with the page's own key. */
export async function removeSaved(page: Page): Promise<void> {
  const accountId = await page.getByTestId("loop").getAttribute("data-account");
  if (accountId === null) throw new Error("nothing saved on this page");
  await removeAccount(page, accountId);
}

/** accounts.removeMine for one account, with this page's own key: false if already removed. */
export async function removeAccount(page: Page, accountId: string): Promise<boolean> {
  const key = await page.evaluate(() => window.localStorage.getItem("sw:device"));
  if (key === null) throw new Error("this page has no device key");
  const keyHash = createHash("sha256").update(key).digest("hex");
  const client = new ConvexHttpClient(process.env.E2E_CONVEX_URL ?? CONVEX_URL);
  const result = (await client.mutation(anyApi.accounts!.removeMine!, { accountId, keyHash })) as {
    removed: boolean;
  };
  return result.removed;
}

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

/** Types a sentence and asks for its arrow; the typed box may already be open. */
export async function typeAndDraw(page: Page, text: string): Promise<void> {
  const box = page.getByRole("textbox", { name: "Type what happened" });
  if (!(await box.isVisible())) await page.getByRole("button", { name: "Type it" }).click();
  await box.fill(text);
  await page.getByRole("button", { name: "Draw it" }).click();
}

/** The share box's words: a judge room's box says the story stays out of the public count. */
export const SHARE_BOX = {
  public: "Show it on the public corner",
  judge: "Share it in the judge room, outside the public count",
};

/** Saves from the consent step, shared or not, and checks the box names the room it is in. */
export async function save(page: Page, share: boolean): Promise<void> {
  const sheet = page.getByRole("region", { name: "Check your words" });
  await expect(sheet).toBeVisible();
  const judge = new URL(page.url()).searchParams.has("judge");
  const box = sheet.getByRole("checkbox", {
    name: judge ? SHARE_BOX.judge : SHARE_BOX.public,
    exact: true,
  });
  if (share) await box.check();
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

export interface Motion {
  name: string;
  startedAt: number;
  endedAt: number | null;
}
export interface Frame {
  start: number;
  duration: number;
}

/** The named motions of a land, from the arrow following its path to the pile lighting. */
export const LOOP_MOTIONS = ["arrow.follow", "arrow.land", "pile.light"];

/** Every named motion the page ran (window.__corner.motion), with its start and end times. */
export async function motions(page: Page): Promise<Motion[]> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __corner?: { motion: Motion[] } }).__corner;
    return probe?.motion.map((m) => ({ ...m })) ?? [];
  });
}

/**
 * The performance mark landInJudgeRoom sets just before it taps the street, after every
 * arrow.follow from "Draw it" ended.
 */
const PICK_MARK = "e2e:pick";

/**
 * Waits until the land's own loop motions ran and ended, and returns them: an arrow.follow that
 * started at the street tap or later (one from "Draw it" does not count), an arrow.land and a
 * pile.light, with no loop motion still running. Needs the mark landInJudgeRoom sets.
 */
export async function loopMotionsEnded(page: Page): Promise<Motion[]> {
  const state = async () => {
    const { list, pickAt } = await page.evaluate((mark) => {
      const probe = (window as unknown as { __corner?: { motion: Motion[] } }).__corner;
      const [pick] = performance.getEntriesByName(mark);
      return { list: probe?.motion.map((m) => ({ ...m })) ?? [], pickAt: pick?.startTime ?? null };
    }, PICK_MARK);
    const loop = list.filter((m) => LOOP_MOTIONS.includes(m.name));
    return {
      pickMarked: pickAt !== null,
      followSincePick:
        pickAt !== null && loop.some((m) => m.name === "arrow.follow" && m.startedAt >= pickAt),
      named: [...new Set(loop.map((m) => m.name))].sort(),
      running: loop.filter((m) => m.endedAt === null).map((m) => m.name),
    };
  };
  await expect.poll(state).toEqual({
    pickMarked: true,
    followSincePick: true,
    named: [...LOOP_MOTIONS].sort(),
    running: [],
  });
  return (await motions(page)).filter((m) => LOOP_MOTIONS.includes(m.name));
}

/**
 * Lands the test sentence in a judge room, which never touches the public count. `opened` runs
 * once the corner is ready, before anything is typed.
 */
export async function landInJudgeRoom(page: Page, opened?: () => Promise<void>): Promise<void> {
  await openCorner(page, "&judge");
  await opened?.();
  await typeAndDraw(page, TEXT);
  const street = page.getByRole("button", { name: WEST_ON_ROOSEVELT });
  await expect(street).toBeVisible();
  await expect(page.getByTestId("arrow-path")).toHaveCount(2);
  // The street is tapped once the drawing has settled, as a person would. Every earlier
  // arrow.follow has then ended before the mark, so loopMotionsEnded, which counts only a follow
  // that starts at the mark or later, never takes one of them for the tap's.
  await expect
    .poll(() =>
      page.evaluate(() => {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
        const probe = (window as unknown as { __corner?: { motion: Motion[] } }).__corner;
        const follows = probe?.motion.filter((m) => m.name === "arrow.follow") ?? [];
        return follows.length > 0 && follows.every((m) => m.endedAt !== null);
      }),
    )
    .toBe(true);
  await page.evaluate((mark) => performance.mark(mark), PICK_MARK);
  await street.click();
  await save(page, true);
  await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
}

/** Milliseconds from the bb:arrow-land mark to the bb:pile-lit mark (the first changed frame). */
export async function landToLit(page: Page): Promise<number> {
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:pile-lit").length))
    .toBe(1);
  return page.evaluate(() => {
    const [land] = performance.getEntriesByName("bb:arrow-land");
    const [lit] = performance.getEntriesByName("bb:pile-lit");
    return lit!.startTime - land!.startTime;
  });
}

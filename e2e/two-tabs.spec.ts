import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CONVEX_URL } from "./urls";
import type { LiveUpdate, RoomTab } from "./browser/room-client";
import {
  neighbors,
  openCorner,
  removeSaved,
  save,
  settledNeighbors,
  typeAndDraw,
  WEST_ON_ROOSEVELT,
} from "./loop-page";

// Two browser contexts on one room: the owner's tab saves an account, and both tabs see it
// land. The count rises once the clerk publishes it. The first test drives Convex
// through a client built in the page (e2e/browser/room-client.ts); the second drives the corner
// page itself, with the second screen on the room page. Both move the public count of one
// corner, so they run one after the other. The account text is TEST DATA written for these
// tests, and each account is removed again at the end.

test.describe.configure({ mode: "serial" });

const convexUrl = process.env.E2E_CONVEX_URL ?? CONVEX_URL;
const SLUG = "chi-halsted-roosevelt";
/** TEST DATA. Parses as a car from Roosevelt turning left onto Halsted. */
const TEXT = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";

type TabWindow = Window & { tab: RoomTab };

async function openTab(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (url) => {
    // A variable, so neither TypeScript nor Vite tries to resolve it at build time.
    const path = "/e2e/browser/room-client.ts";
    const { connect } = (await import(
      /* @vite-ignore */ path
    )) as typeof import("./browser/room-client");
    (window as unknown as TabWindow).tab = connect(url);
  }, convexUrl);
}

function run(page: Page, name: string, args: Record<string, unknown>): Promise<unknown> {
  return page.evaluate(([n, a]) => (window as unknown as TabWindow).tab.run(n, a), [
    name,
    args,
  ] as const);
}

function updates(page: Page): Promise<(LiveUpdate | null)[]> {
  return page.evaluate(() => [...(window as unknown as TabWindow).tab.updates]);
}

test("both tabs on one room see the land before or alongside the count rising", async ({
  browser,
}) => {
  const owner = await browser.newContext();
  const second = await browser.newContext();
  try {
    const ownerPage = await owner.newPage();
    const secondPage = await second.newPage();
    await openTab(ownerPage);
    await openTab(secondPage);

    // The device key stays in the test; the server only ever sees its SHA-256.
    const keyHash = createHash("sha256").update(randomBytes(32)).digest("hex");
    const { roomId } = (await run(ownerPage, "rooms:open", {
      cornerSlug: SLUG,
      keyHash,
      kind: "public",
    })) as { roomId: string };

    for (const page of [ownerPage, secondPage]) {
      await page.evaluate(
        ([slug, id]) => (window as unknown as TabWindow).tab.watchLive(slug, id),
        [SLUG, roomId] as const,
      );
    }
    // Both tabs have the state before the account.
    await expect.poll(async () => (await updates(ownerPage)).length).toBeGreaterThan(0);
    await expect.poll(async () => (await updates(secondPage)).length).toBeGreaterThan(0);
    const before = (await updates(secondPage)).at(-1)?.neighboursPublic ?? Number.NaN;
    expect(Number.isFinite(before)).toBe(true);

    await run(ownerPage, "rooms:pushPartial", {
      roomId,
      keyHash,
      words: "a car on Roosevelt turning left",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.9,
      engine: "typed",
    });
    const added = (await run(ownerPage, "accounts:add", {
      roomId,
      keyHash,
      text: TEXT,
      engine: "typed",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
    })) as { accountId: string; matchCount: number; stamp: string; held: boolean };
    // Queued for publication: held would mean this backend's shared caps were already full.
    expect(added.held).toBe(false);

    for (const page of [ownerPage, secondPage]) {
      await expect
        .poll(async () => (await updates(page)).at(-1)?.neighboursPublic)
        .toBe(before + 1);
      const seen = await updates(page);
      const first = seen.findIndex((u) => u?.room?.live?.landed !== undefined);
      // A subscription can combine the save and publication into one update.
      expect(first).toBeGreaterThan(0);
      expect(seen[first]?.room?.live?.landed).toMatchObject({
        accountId: added.accountId,
        matchCount: added.matchCount,
        stamp: added.stamp,
        held: false,
      });
      expect(seen.at(-1)?.room?.live?.landed?.accountId).toBe(added.accountId);
      expect(seen.slice(0, first).every((u) => u?.neighboursPublic === before)).toBe(true);
    }
    // Not vacuous: the judge door has crashes on file that moved this way.
    expect(added.stamp).toBe("MATCH");
    expect(added.matchCount).toBeGreaterThan(0);

    // Clean up: the TEST DATA account stops counting.
    await run(ownerPage, "accounts:removeMine", { accountId: added.accountId, keyHash });
    await expect
      .poll(async () => (await updates(secondPage)).at(-1)?.neighboursPublic)
      .toBe(before);
  } finally {
    await owner.close();
    await second.close();
  }
});

/** One snapshot per DOM change on the second screen: the arrow's look and the count line. */
interface ScreenFrame {
  look: string | null;
  count: string;
}

test("the page: both screens count a published story and only the owner sees the badge", async ({
  browser,
}) => {
  const owner = await browser.newContext();
  const second = await browser.newContext();
  try {
    const ownerPage = await owner.newPage();
    await openCorner(ownerPage);
    // Nothing about a telling goes to the room until the person opens a second screen. It
    // opens the room page in a new tab; the screen here then says the arrow will show there.
    const popup = ownerPage.waitForEvent("popup");
    await ownerPage.getByRole("button", { name: "Big screen" }).click();
    const tab = await popup;
    await tab.waitForURL(new RegExp(`/c/${SLUG}/r/[A-Za-z0-9]+$`), { timeout: 15_000 });
    const roomPath = new URL(tab.url()).pathname;
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
    const notice = "Your arrow appears on the big screen. Your words stay on this phone.";
    await expect(ownerPage.getByText(notice)).toBeVisible();
    await expect(
      ownerPage.getByRole("button", { name: "Tell what happened" }),
    ).toHaveAccessibleDescription(notice);

    const secondPage = await second.newPage();
    await secondPage.addInitScript(() => {
      const frames: { look: string | null; count: string }[] = [];
      (window as unknown as { __frames: typeof frames }).__frames = frames;
      const snap = () => {
        const look =
          document.querySelector('[data-testid="voice-arrow"]')?.getAttribute("data-look") ?? null;
        const count = document.querySelector('[data-testid="count-line"]')?.textContent ?? "";
        const last = frames.at(-1);
        if (!last || last.look !== look || last.count !== count) frames.push({ look, count });
      };
      new MutationObserver(snap).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
    await secondPage.goto(`${roomPath}?nointro`);
    await typeAndDraw(ownerPage, TEXT);
    await expect(
      ownerPage.getByRole("textbox", { name: "Type what happened" }),
    ).toHaveAccessibleDescription(notice);
    await ownerPage.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
    // The second screen shows the owner's arrow, before anything is saved.
    const secondArrow = secondPage.getByTestId("voice-arrow");
    await expect(secondArrow).toHaveAttribute("data-from-leg", "roosevelt-w", { timeout: 15_000 });
    await expect(secondArrow).toHaveAttribute("data-look", "solid");
    // A public room's words never reach a second screen.
    await expect(secondPage.getByTestId("room-words")).toHaveCount(0);
    expect(await secondPage.content()).not.toContain(TEXT);
    const before = await settledNeighbors(secondPage);
    const ownerBefore = await settledNeighbors(ownerPage);
    expect(ownerBefore).toBe(before);

    await save(ownerPage, true);

    // The owner: the arrow lands, the stamp shows, matching records light, the count rises.
    const arrow = ownerPage.getByTestId("voice-arrow");
    await expect(arrow).toHaveAttribute("data-look", "landed");
    await expect(arrow).toHaveAttribute("data-engine", "typed");
    await expect(ownerPage.getByText("Typed", { exact: true })).toBeVisible();
    await expect(ownerPage.getByText(/^Same way as [1-9]\d* on file$/)).toBeVisible();
    await expect(ownerPage.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]\d*$/);
    await expect.poll(() => neighbors(ownerPage)).toBe(before + 1);

    await expect(ownerPage.getByText("Clerk: published")).toBeVisible();
    await expect(secondPage.getByText(/^Clerk:/)).toHaveCount(0);

    // The second screen must never count the story before the arrow lands.
    await expect(secondArrow).toHaveAttribute("data-look", "landed");
    await expect(secondPage.getByText(/^Same way as [1-9]\d* on file$/)).toBeVisible();
    await expect.poll(() => neighbors(secondPage)).toBe(before + 1);
    const frames = await secondPage.evaluate(
      () => (window as unknown as { __frames: ScreenFrame[] }).__frames,
    );
    const counted = (f: ScreenFrame) =>
      new RegExp(`\\b${before + 1} near-miss reports?\\b`).test(f.count);
    const first = frames.findIndex((f) => f.look === "landed");
    expect(first).toBeGreaterThan(0);
    expect(frames.findIndex(counted)).toBeGreaterThanOrEqual(first);
    expect(frames.slice(0, first).some(counted)).toBe(false);

    // Clean up: the TEST DATA account stops counting.
    await removeSaved(ownerPage);
    await expect.poll(() => neighbors(secondPage)).toBe(before);
  } finally {
    await owner.close();
    await second.close();
  }
});

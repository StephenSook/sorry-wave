import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CONVEX_URL } from "./urls";
import type { LiveUpdate, RoomTab } from "./browser/room-client";

// Two browser contexts on one room: the owner's tab saves an account, and both tabs see it
// land, with the public count risen, in one subscription update. No page drives rooms and
// accounts yet (that is frontend work), so each tab drives Convex through a client it builds
// in the page (e2e/browser/room-client.ts), not through the UI. The account text is TEST
// DATA written for this test, and the account is removed again at the end.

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

test("both tabs on one room see the land and the count rise in one update", async ({ browser }) => {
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
    // Counted, not held: held would mean this backend's shared caps were already full.
    expect(added.held).toBe(false);

    for (const page of [ownerPage, secondPage]) {
      await expect
        .poll(async () => (await updates(page)).some((u) => u?.room?.live?.landed !== undefined))
        .toBe(true);
      const seen = await updates(page);
      const first = seen.findIndex((u) => u?.room?.live?.landed !== undefined);
      // The first update that carries the land also carries the risen count: one update,
      // never a land without its count or a count without its land.
      expect(seen[first]?.room?.live?.landed).toMatchObject({
        accountId: added.accountId,
        matchCount: added.matchCount,
        stamp: added.stamp,
        held: false,
      });
      expect(seen[first]?.neighboursPublic).toBe(before + 1);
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

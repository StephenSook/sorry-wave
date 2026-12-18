// Tests for the stories list (convex/stories.ts). Corners, rooms, accounts and their words are
// TEST DATA written straight to the tables for these tests, not anyone's story.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { STORIES_PAGE_MAX } from "./stories";
import { modules } from "./test.setup";

const CHI = "chi-halsted-roosevelt";
const OTHER = "ga-chastain-frey";
const NOW = Date.UTC(2026, 11, 17, 15, 0);

type Planted = {
  words: string;
  status?: Doc<"accounts">["status"];
  pile?: Doc<"accounts">["pile"];
  corner?: string;
  /** null: no consent row at all. */
  storeWords?: boolean | null;
  otherParty?: Doc<"accounts">["otherParty"];
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Two TEST DATA corners, then one account per entry, each a second after the last. */
async function plant(entries: Planted[]) {
  const t = convexTest(schema, modules);
  const ids: Id<"accounts">[] = [];
  const corners = new Map<string, { cornerId: Id<"corners">; roomId: Id<"rooms"> }>();
  for (const slug of [CHI, OTHER]) {
    corners.set(
      slug,
      await t.run(async (ctx) => {
        const cornerId = await ctx.db.insert("corners", {
          slug,
          title: "Test corner",
          city: "Test city",
          radiusM: 40,
          sourceKind: "arrows",
          legs: [{ legId: "roosevelt-w", name: "West Roosevelt Road", bearingDeg: 268.8 }],
          snapshotSha256: "0".repeat(64),
          windowStart: "2020-01-01",
          windowEnd: "2020-02-01",
          attribution: [],
          judgeDoor: false,
        });
        const roomId = await ctx.db.insert("rooms", {
          cornerId,
          kind: "public",
          keyHash: "a".repeat(64),
          expiresAt: NOW + 1_000_000,
        });
        return { cornerId, roomId };
      }),
    );
  }
  for (const e of entries) {
    vi.setSystemTime(Date.now() + 1000);
    const { cornerId, roomId } = corners.get(e.corner ?? CHI)!;
    ids.push(
      await t.run(async (ctx) => {
        const accountId = await ctx.db.insert("accounts", {
          cornerId,
          roomId,
          pile: e.pile ?? "public",
          seat: "walker",
          fromLeg: "roosevelt-w",
          movement: "LEFT",
          ...(e.otherParty === undefined ? {} : { otherParty: e.otherParty }),
          movementKey: "roosevelt-w:LEFT",
          monthBucket: "2026-12",
          engine: "typed",
          status: e.status ?? "published",
          wordsKept: e.words,
          parseVersion: 1,
          kernelHash: "0".repeat(64),
        });
        if (e.storeWords !== null) {
          await ctx.db.insert("consents", {
            accountId,
            publicCorner: true,
            storeWords: e.storeWords ?? true,
            trainingDisclosed: true,
            version: 1,
          });
        }
        return accountId;
      }),
    );
  }
  return { t, ids };
}

const first = (numItems: number) => ({ numItems, cursor: null });

it("lists only the corner's published public-room stories, newest first", async () => {
  const { t, ids } = await plant([
    { words: "older public" },
    { words: "judge room", pile: "judge" },
    { words: "still pending", status: "pending" },
    { words: "kept private", status: "scrubbed" },
    { words: "over the flood cap", status: "held" },
    { words: "taken back", status: "removed" },
    { words: "another corner", corner: OTHER },
    { words: "newer public" },
  ]);
  const { page, isDone } = await t.query(api.stories.list, {
    cornerSlug: CHI,
    paginationOpts: first(20),
  });
  expect(page.map((s) => s.id)).toEqual([ids[7], ids[0]]);
  expect(isDone).toBe(true);
});

it("returns the month, the arrow and the other party, and nothing finer", async () => {
  const { t, ids } = await plant([{ words: "planted words", otherParty: "vehicle" }]);
  const { page } = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) });
  expect(page).toEqual([
    {
      id: ids[0],
      monthBucket: "2026-12",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      otherParty: "vehicle",
    },
  ]);
});

it("keeps every story's words back while SW_STORY_WORDS is not 1", async () => {
  for (const value of [undefined, "0", "true", " 1"]) {
    if (value !== undefined) vi.stubEnv("SW_STORY_WORDS", value);
    const { t } = await plant([{ words: "planted words A", storeWords: true }]);
    const json = JSON.stringify(
      await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) }),
    );
    expect(json, String(value)).not.toContain("planted words");
    vi.unstubAllEnvs();
  }
});

it("with SW_STORY_WORDS at 1, shows words only where the consent stores them", async () => {
  vi.stubEnv("SW_STORY_WORDS", "1");
  const { t } = await plant([
    { words: "planted words A", storeWords: true },
    { words: "planted words B", storeWords: false },
    { words: "planted words C", storeWords: null },
  ]);
  const { page } = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) });
  expect(page.map((s) => s.wordsKept)).toEqual([undefined, undefined, "planted words A"]);
});

it("pages through the list with the cursor it returns", async () => {
  const { t, ids } = await plant([{ words: "a" }, { words: "b" }, { words: "c" }]);
  const one = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(2) });
  expect(one.page.map((s) => s.id)).toEqual([ids[2], ids[1]]);
  expect(one.isDone).toBe(false);
  const two = await t.query(api.stories.list, {
    cornerSlug: CHI,
    paginationOpts: { numItems: 2, cursor: one.continueCursor },
  });
  expect(two.page.map((s) => s.id)).toEqual([ids[0]]);
  expect(two.isDone).toBe(true);
});

it(`reads at most ${STORIES_PAGE_MAX} stories a page, whatever the caller asks`, async () => {
  const { t } = await plant(
    Array.from({ length: STORIES_PAGE_MAX + 3 }, (_, i) => ({ words: `w${i}` })),
  );
  const big = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(10_000) });
  expect(big.page).toHaveLength(STORIES_PAGE_MAX);
  expect(big.isDone).toBe(false);
});

it("has no stories for a corner that does not exist", async () => {
  const { t } = await plant([{ words: "planted words" }]);
  expect(
    await t.query(api.stories.list, { cornerSlug: "nowhere", paginationOpts: first(5) }),
  ).toEqual({ page: [], isDone: true, continueCursor: "" });
});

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

// The other party's kind is the grammar's guess from a noun ("someone" reads as a vehicle, "a
// woman ... in her car" as a walker), so it is not shown as fact.
it("returns the month and the arrow, and nothing finer or guessed", async () => {
  const { t, ids } = await plant([{ words: "planted words", otherParty: "vehicle" }]);
  const { page } = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) });
  expect(page).toEqual([
    {
      id: ids[0],
      monthBucket: "2026-12",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    },
  ]);
});

it("never returns a story's words, even where the consent stores them", async () => {
  // A stale switch from before the words were cut must not bring them back.
  vi.stubEnv("SW_STORY_WORDS", "1");
  const { t } = await plant([
    { words: "planted words, on Monday at noon", storeWords: true },
    { words: "planted words, kept private", storeWords: false },
  ]);
  const json = JSON.stringify(
    await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) }),
  );
  expect(json).not.toContain("planted words");
  expect(json).not.toContain("wordsKept");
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

it(`asks for at most ${STORIES_PAGE_MAX} stories in a new page, whatever the caller asks`, async () => {
  const { t } = await plant(
    Array.from({ length: STORIES_PAGE_MAX + 3 }, (_, i) => ({ words: `w${i}` })),
  );
  const big = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(10_000) });
  expect(big.page).toHaveLength(STORIES_PAGE_MAX);
  expect(big.isDone).toBe(false);
});

it("keeps a page's range when the client pins its end, as splitting a grown page does", async () => {
  const { t, ids } = await plant([{ words: "a" }, { words: "b" }, { words: "c" }, { words: "d" }]);
  const loaded = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(2) });
  const again = await t.query(api.stories.list, {
    cornerSlug: CHI,
    paginationOpts: { numItems: 1, cursor: null, endCursor: loaded.continueCursor },
  });
  expect(again.page.map((s) => s.id)).toEqual([ids[3], ids[2]]);
});

it("has no stories for a corner still in its first seed", async () => {
  const { t } = await plant([{ words: "planted words" }]);
  await t.run(async (ctx) => {
    const corner = await ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", CHI))
      .unique();
    if (corner === null) throw new Error("no corner");
    await ctx.db.patch("corners", corner._id, { staging: true });
  });
  expect(await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(5) })).toEqual({
    page: [],
    isDone: true,
    continueCursor: "",
  });
});

it("reads a whole number of stories, and a full page for a count that is not a number", async () => {
  const { t } = await plant([{ words: "a" }, { words: "b" }, { words: "c" }]);
  const part = await t.query(api.stories.list, { cornerSlug: CHI, paginationOpts: first(1.7) });
  expect(part.page).toHaveLength(1);
  const odd = await t.query(api.stories.list, {
    cornerSlug: CHI,
    paginationOpts: first(Number.NaN),
  });
  expect(odd.page).toHaveLength(3);
});

it("has no stories for a corner that does not exist", async () => {
  const { t } = await plant([{ words: "planted words" }]);
  expect(
    await t.query(api.stories.list, { cornerSlug: "nowhere", paginationOpts: first(5) }),
  ).toEqual({ page: [], isDone: true, continueCursor: "" });
});

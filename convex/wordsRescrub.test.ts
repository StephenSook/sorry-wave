// Tests for the saved-words re-scrub (convex/wordsRescrub.ts). Corners, rooms and accounts are
// TEST DATA written straight to the tables, standing in for rows an older scrub saved.
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

/** One TEST DATA corner and room, then one account per entry (undefined: no words). */
async function plant(words: (string | undefined)[]) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const cornerId = await ctx.db.insert("corners", {
      slug: "chi-halsted-roosevelt",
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
      expiresAt: Date.now() + 1_000_000,
    });
    const out: Id<"accounts">[] = [];
    for (const w of words) {
      out.push(
        await ctx.db.insert("accounts", {
          cornerId,
          roomId,
          pile: "public",
          seat: "walker",
          fromLeg: "roosevelt-w",
          movement: "LEFT",
          movementKey: "roosevelt-w:LEFT",
          monthBucket: "2026-12",
          engine: "typed",
          status: "published",
          ...(w === undefined ? {} : { wordsKept: w }),
          parseVersion: 1,
          kernelHash: "0".repeat(64),
        }),
      );
    }
    return out;
  });
  const wordsOf = async () =>
    await t.run(async (ctx) =>
      Promise.all(ids.map(async (id) => (await ctx.db.get("accounts", id))?.wordsKept ?? null)),
    );
  return { t, wordsOf };
}

it("stores words that scrub to nothing, or were empty, as no words", async () => {
  const { t, wordsOf } = await plant(["", "   ", "Monday", "planted words"]);
  const run = await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: false });
  expect(run).toMatchObject({ scanned: 4, changed: 3 });
  expect(await wordsOf()).toEqual([null, null, "[time]", "planted words"]);
});

it("reaches words a first pass leaves behind in one run", async () => {
  const { t, wordsOf } = await plant(["planted words, at 8:42-my name is maria lopez yeah"]);
  await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: false });
  expect(await wordsOf()).toEqual(["planted words, at [time]-my name is [name] yeah"]);
  const again = await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: false });
  expect(again.changed).toBe(0);
});

const OLD = [
  "planted words, on Monday at noon a car turned left",
  "planted words, a car turned left on Halsted",
  undefined,
  "planted words, on the 17th of December at night",
];

it("a dry run counts the words a re-scrub would change and writes nothing", async () => {
  const { t, wordsOf } = await plant(OLD);
  const result = await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: true });
  expect(result).toMatchObject({ scanned: 4, changed: 2, isDone: true });
  expect(await wordsOf()).toEqual(OLD.map((w) => w ?? null));
});

it("takes days and times of day out of saved words, and a second run changes nothing", async () => {
  const { t, wordsOf } = await plant(OLD);
  const first = await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: false });
  expect(first.changed).toBe(2);
  expect(await wordsOf()).toEqual([
    "planted words, on [time] at [time] a car turned left",
    "planted words, a car turned left on Halsted",
    null,
    "planted words, on [time] at [time]",
  ]);
  const again = await t.mutation(internal.wordsRescrub.batch, { cursor: null, dryRun: false });
  expect(again.changed).toBe(0);
});

it("pages through every account with the cursor it returns", async () => {
  const { t, wordsOf } = await plant(OLD);
  let cursor: string | null = null;
  let scanned = 0;
  let changed = 0;
  for (let i = 0; i < 10; i++) {
    const page: { scanned: number; changed: number; isDone: boolean; continueCursor: string } =
      await t.mutation(internal.wordsRescrub.batch, { cursor, dryRun: false, numItems: 1 });
    scanned += page.scanned;
    changed += page.changed;
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  expect({ scanned, changed }).toEqual({ scanned: 4, changed: 2 });
  expect((await wordsOf()).join(" ")).not.toMatch(/Monday|noon|17th|night/);
});

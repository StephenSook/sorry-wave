// Tests for rooms (convex/rooms.ts). Every room, key and word here is TEST DATA, invented
// for the test: no real person's story or device. The corner rows come from the committed
// Chicago snapshot, as in convex/corners.test.ts.
import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { LIVE_WORDS_MS, ROOM_TTL_MS, WATCHDOG_DELAY_MS } from "./rooms";
import { keyListSha256 } from "../data/record-checks.mjs";

const SLUG = "chi-halsted-roosevelt";
const SHA = "7748f1ebc4bdbd3782e37495af9053e2724c7b9542ed4e71374f96e2720c7b3b";
const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);
const NOW = Date.UTC(2026, 11, 17, 15, 0);

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
type T = ReturnType<typeof setup>;

/** The judge-door corner with its four legs (data/corners/chi-halsted-roosevelt.json), no rows. */
async function seedCorner(t: T, finish = true, slug = SLUG) {
  await t.mutation(internal.seed.upsertCorner, {
    slug,
    city: "Chicago, IL",
    radiusM: 40,
    legs: [
      { legId: "roosevelt-e", name: "West Roosevelt Road", bearingDeg: 89.1 },
      { legId: "halsted-s", name: "South Halsted Street", bearingDeg: 178.8 },
      { legId: "roosevelt-w", name: "West Roosevelt Road", bearingDeg: 268.8 },
      { legId: "halsted-n", name: "South Halsted Street", bearingDeg: 359.1 },
    ],
    snapshotSha256: SHA,
    windowStart: "2015-08-29",
    windowEnd: "2026-11-18",
    retrievedAt: "2026-12-16T04:39:52Z",
    rowCount: 0,
    keysSha256: await keyListSha256([]),
  });
  if (!finish) return;
  await t.mutation(internal.seed.finishRecords, {
    slug,
    snapshotSha256: SHA,
    sourceKeys: [],
  });
}

async function roomRow(t: T, roomId: Id<"rooms">) {
  return await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
}

/** The data of the ConvexError a call rejected with. */
async function refusalData(
  call: Promise<unknown>,
): Promise<{ code: string; [k: string]: unknown }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ConvexError) return error.data as { code: string };
    throw error;
  }
  throw new Error("the call was not refused");
}

/** The `code` of a ConvexError a call rejected with. */
async function refusal(call: Promise<unknown>): Promise<string> {
  return (await refusalData(call)).code;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // The rate limiter starts each fixed window at a random point in its period when no start
  // is configured. Pin it to "now" so every window in a test runs its full length.
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("rooms.open", () => {
  it("opens a room for 24 hours and stores only the key hash it was given", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId, expiresAt } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    // convex-test moves its clock forward 1 ms per commit while time is frozen.
    expect(expiresAt - NOW).toBeGreaterThanOrEqual(ROOM_TTL_MS);
    expect(expiresAt - NOW).toBeLessThan(ROOM_TTL_MS + 1000);
    expect(ROOM_TTL_MS).toBe(24 * 60 * 60 * 1000);
    const row = await roomRow(t, roomId);
    expect(row).toMatchObject({ kind: "public", keyHash: KEY, expiresAt });
    expect(row?.live).toBeUndefined();
  });

  it("refuses a key that is not a SHA-256 in lowercase hex, so a raw device key is never stored", async () => {
    const t = setup();
    await seedCorner(t);
    for (const keyHash of ["my-device-key", "A".repeat(64), "a".repeat(63), "a".repeat(65)]) {
      expect(
        await refusal(t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash, kind: "public" })),
      ).toBe("BAD_KEY");
    }
    expect(await t.run(async (ctx) => await ctx.db.query("rooms").collect())).toEqual([]);
  });

  it("refuses a corner that does not exist", async () => {
    const t = setup();
    await seedCorner(t);
    expect(
      await refusal(
        t.mutation(api.rooms.open, { cornerSlug: "nowhere", keyHash: KEY, kind: "judge" }),
      ),
    ).toBe("NO_CORNER");
  });

  it("refuses a corner still in its first seed, here and for a text thread", async () => {
    const t = setup();
    await seedCorner(t, false);
    expect(
      await refusal(t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash: KEY, kind: "judge" })),
    ).toBe("NO_CORNER");
    expect(await t.query(internal.photonData.place, { slug: SLUG, parsed: {} })).toEqual({
      status: "no_corner",
    });
  });

  /** TEST DATA device key hashes: 64 hex characters, one per number. */
  const device = (i: number) => (i + 1).toString(16).padStart(64, "0");
  const openAs = (t: T, keyHash: string, kind: "public" | "judge" = "public") =>
    t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash, kind });

  it("refuses public and judge room opens while SW_PAUSE=1", async () => {
    const t = setup();
    await seedCorner(t);
    vi.stubEnv("SW_PAUSE", "1");
    expect(await refusal(openAs(t, KEY))).toBe("PAUSED");
    expect(await refusal(openAs(t, KEY, "judge"))).toBe("PAUSED");
    expect(await t.run((ctx) => ctx.db.query("rooms").collect())).toEqual([]);
  });

  it("refuses the 11th open from one device inside 10 minutes while a second device still opens", async () => {
    const t = setup();
    await seedCorner(t);
    for (let i = 0; i < 10; i++) await openAs(t, KEY);
    const eleventh = await refusalData(openAs(t, KEY));
    expect(eleventh.code).toBe("SLOW_DOWN");
    expect(eleventh.retryAfterMs).toBeGreaterThan(0);
    await openAs(t, OTHER_KEY);
    vi.setSystemTime(NOW + 10 * 60_000 + 1000);
    await openAs(t, KEY);
  });

  it("refuses the 61st public room in a minute across the whole site", async () => {
    const t = setup();
    await seedCorner(t);
    for (let i = 0; i < 60; i++) await openAs(t, device(i));
    expect(await refusal(openAs(t, KEY))).toBe("BUSY");
    vi.setSystemTime(NOW + 61_000);
    await openAs(t, KEY);
  });

  it("public opens that use up the public bucket do not refuse a judge room", async () => {
    const t = setup();
    await seedCorner(t);
    for (let i = 0; i < 60; i++) await openAs(t, device(i));
    expect(await refusal(openAs(t, KEY))).toBe("BUSY");
    const { roomId } = await openAs(t, KEY, "judge");
    expect((await roomRow(t, roomId))?.kind).toBe("judge");
  });

  it("a device past its own limit is told so first, and uses none of the site's bucket", async () => {
    const t = setup();
    await seedCorner(t);
    for (let i = 0; i < 10; i++) await openAs(t, KEY);
    for (let i = 0; i < 5; i++) expect(await refusal(openAs(t, KEY))).toBe("SLOW_DOWN");
    // The five refused opens took nothing from the site: 50 more devices fill it to 60.
    for (let i = 0; i < 50; i++) await openAs(t, device(i));
    expect(await refusal(openAs(t, OTHER_KEY))).toBe("BUSY");
    // With the site busy too, the looping device still hears about its own limit.
    expect(await refusal(openAs(t, KEY))).toBe("SLOW_DOWN");
  });
});

describe("rooms.current", () => {
  it("returns the room without its key hash for the right key", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId, expiresAt } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "judge",
    });
    const room = await t.query(api.rooms.current, { roomId, keyHash: KEY });
    expect(room).toEqual({
      _id: roomId,
      cornerSlug: SLUG,
      kind: "judge",
      expiresAt,
      expired: false,
      live: null,
    });
    expect(JSON.stringify(room)).not.toContain(KEY);
  });

  it("refuses a wrong key hash", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    expect(await refusal(t.query(api.rooms.current, { roomId, keyHash: OTHER_KEY }))).toBe(
      "WRONG_KEY",
    );
  });

  it("says when the room has expired", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId, expiresAt } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    vi.setSystemTime(expiresAt - 1);
    expect((await t.query(api.rooms.current, { roomId, keyHash: KEY }))?.expired).toBe(false);
    vi.setSystemTime(expiresAt);
    expect((await t.query(api.rooms.current, { roomId, keyHash: KEY }))?.expired).toBe(true);
  });
});

describe("rooms.pushPartial", () => {
  async function openRoom(t: T) {
    await seedCorner(t);
    return (await t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash: KEY, kind: "public" }))
      .roomId;
  }

  async function expiresAtOf(t: T, roomId: Id<"rooms">) {
    const row = await roomRow(t, roomId);
    if (row === null) throw new Error("test setup: no room");
    return row.expiresAt;
  }

  it("writes the live words for the owner, and the leg, movement and progress for the second screen", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    const result = await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car on Roosevelt turning left",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.5,
      engine: "voice",
    });
    expect(result).toEqual({ written: true });
    const live = await t.query(api.corners.live, { slug: SLUG, roomId });
    expect(live?.room?.live).toEqual({
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.5,
      engine: "voice",
    });
    // The owner's own view keeps the words and the time of the last write.
    const mine = await t.query(api.rooms.current, { roomId, keyHash: KEY });
    expect(mine?.live?.words).toBe("a car on Roosevelt turning left");
    expect((mine?.live?.updatedAt ?? 0) - NOW).toBeLessThan(1000);
  });

  it("the public view of a room carries no exact time, before or after an account lands", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car on Roosevelt turning left",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.5,
      engine: "typed",
    });
    const times = (view: unknown): string[] => {
      const found: string[] = [];
      JSON.stringify(view, (key, value: unknown) => {
        if (key === "updatedAt" || key === "expiresAt") found.push(key);
        if (typeof value === "number" && value > 1e12) found.push(`${key}=${value}`);
        return value;
      });
      return found;
    };
    const talking = await t.query(api.corners.live, { slug: SLUG, roomId });
    expect(talking?.room).toMatchObject({ _id: roomId, kind: "public", expired: false });
    expect(times(talking)).toEqual([]);
    // The clear counter is server bookkeeping: the row has it, the public view does not.
    expect((await roomRow(t, roomId))?.live?.clearGen).toEqual(expect.any(Number));
    expect(JSON.stringify(talking)).not.toContain("clearGen");

    const added = await t.mutation(api.accounts.add, {
      roomId,
      keyHash: KEY,
      text: "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.",
      engine: "typed",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
    });
    const landed = await t.query(api.corners.live, { slug: SLUG, roomId });
    expect(landed?.room?.live?.landed?.accountId).toBe(added.accountId);
    expect(times(landed)).toEqual([]);
    expect(JSON.stringify(landed)).not.toContain("clearGen");

    // A second past expiry (the test clock drifts a few ms per commit).
    vi.setSystemTime(NOW + ROOM_TTL_MS + 1000);
    expect((await t.query(api.corners.live, { slug: SLUG, roomId }))?.room?.expired).toBe(true);
  });

  it("never shows a public room's words to anyone but its owner", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car on Roosevelt turning left",
      progress: 0.1,
      engine: "voice",
    });
    const view = await t.query(api.corners.live, { slug: SLUG, roomId });
    expect(view?.room?.live?.progress).toBe(0.1);
    expect(JSON.stringify(view)).not.toContain("Roosevelt turning");
    expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId })).toBeNull();
    // The owner, holding the room's key, still reads them.
    expect((await t.query(api.rooms.current, { roomId, keyHash: KEY }))?.live?.words).toBe(
      "a car on Roosevelt turning left",
    );
  });

  it("shows a judge room's words on its second screen, scrubbed again with today's rules", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "judge",
    });
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car on Roosevelt turning left",
      progress: 0.1,
      engine: "voice",
    });
    expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId })).toEqual({
      words: "a car on Roosevelt turning left",
    });
    // The room view carries no words, judge room or not.
    expect(JSON.stringify(await t.query(api.corners.live, { slug: SLUG, roomId }))).not.toContain(
      "Roosevelt turning",
    );
    // Words written under an older scrub, which kept the day and the time of day.
    await t.run(async (ctx) => {
      const row = await ctx.db.get("rooms", roomId);
      if (!row?.live) throw new Error("no live words");
      await ctx.db.patch("rooms", roomId, {
        live: { ...row.live, words: "Monday at noon a car on Roosevelt turning left" },
      });
    });
    expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId })).toEqual({
      words: "[time] at [time] a car on Roosevelt turning left",
    });
    // Another corner's slug, a real one, or the room past its end, reads nothing.
    await seedCorner(t, true, "ga-chastain-frey");
    expect(await t.query(api.corners.judgeWords, { slug: "ga-chastain-frey", roomId })).toBeNull();
    expect(await t.query(api.corners.judgeWords, { slug: "nowhere", roomId })).toBeNull();
    vi.setSystemTime(NOW + ROOM_TTL_MS + 1000);
    expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId })).toBeNull();
  });

  it("reads a room code from the address that is no real room as a gone room, without throwing", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "judge",
    });
    // A real room still loads.
    expect((await t.query(api.corners.live, { slug: SLUG, roomId }))?.room?._id).toBe(roomId);
    // A link cut short, a typo, or any text the room route accepts: not a well-formed id.
    for (const code of ["stylecheckgone", roomId.slice(0, -1), "a", "A-_9".repeat(16)]) {
      expect((await t.query(api.corners.live, { slug: SLUG, roomId: code }))?.room).toBeNull();
      expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId: code })).toBeNull();
    }
    // A well-formed id of a room that no longer exists, and a real id from another table.
    const { roomId: deleted } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "judge",
    });
    const cornerId = await t.run(async (ctx) => {
      await ctx.db.delete("rooms", deleted);
      return (await ctx.db.query("corners").first())!._id;
    });
    for (const code of [deleted, cornerId]) {
      expect((await t.query(api.corners.live, { slug: SLUG, roomId: code }))?.room).toBeNull();
      expect(await t.query(api.corners.judgeWords, { slug: SLUG, roomId: code })).toBeNull();
    }
  });

  it("scrubs plates, phone numbers and times out of the live words before writing them", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "plate ABC1234 turned left at 8:42 call 404-555-0134",
      progress: 0.3,
      engine: "voice",
    });
    const words = (await roomRow(t, roomId))?.live?.words ?? "";
    for (const secret of ["ABC1234", "8:42", "404-555-0134"]) expect(words).not.toContain(secret);
    expect(words).toContain("turned left");
  });

  it("refuses a wrong key hash and writes nothing", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    const push = { roomId, words: "turning left", progress: 0.2, engine: "voice" as const };
    expect(await refusal(t.mutation(api.rooms.pushPartial, { ...push, keyHash: OTHER_KEY }))).toBe(
      "WRONG_KEY",
    );
    expect((await roomRow(t, roomId))?.live).toBeUndefined();
  });

  it("refuses writes to an expired room", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    vi.setSystemTime(await expiresAtOf(t, roomId));
    expect(
      await refusal(
        t.mutation(api.rooms.pushPartial, {
          roomId,
          keyHash: KEY,
          words: "turning left",
          progress: 0.2,
          engine: "voice",
        }),
      ),
    ).toBe("EXPIRED");
  });

  it("refuses a leg the corner does not have and a progress outside 0 to 1", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    const base = { roomId, keyHash: KEY, words: "left", engine: "voice" as const };
    expect(
      await refusal(
        t.mutation(api.rooms.pushPartial, { ...base, fromLeg: "frey-nw", progress: 0.1 }),
      ),
    ).toBe("BAD_LEG");
    for (const progress of [-0.1, 1.5, Number.NaN]) {
      expect(await refusal(t.mutation(api.rooms.pushPartial, { ...base, progress }))).toBe(
        "BAD_INPUT",
      );
    }
  });

  it("keeps to about one write a second: a push under 500 ms after the last is skipped", async () => {
    const t = setup();
    const roomId = await openRoom(t);
    const push = (words: string) =>
      t.mutation(api.rooms.pushPartial, {
        roomId,
        keyHash: KEY,
        words,
        progress: 0.2,
        engine: "voice",
      });
    expect(await push("a car")).toEqual({ written: true });
    const first = (await roomRow(t, roomId))?.live?.updatedAt ?? Number.NaN;
    vi.setSystemTime(first + 499);
    expect(await push("a car turning")).toEqual({ written: false });
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car");
    vi.setSystemTime(first + 500);
    expect(await push("a car turning left")).toEqual({ written: true });
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning left");
  });
});

describe("rooms.expire", () => {
  it("runs 24 hours after the room opens and deletes a room that holds no account", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    vi.setSystemTime(NOW + ROOM_TTL_MS - 1);
    await t.finishInProgressScheduledFunctions();
    expect(await roomRow(t, roomId)).not.toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await roomRow(t, roomId)).toBeNull();
  });

  it("keeps a room that holds an account, so its owner can still remove it, and clears its words", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a bus turning left",
      progress: 0.4,
      engine: "voice",
    });
    await t.run(async (ctx) => {
      const room = await ctx.db.get("rooms", roomId);
      if (room === null) throw new Error("test setup: no room");
      // A TEST DATA account standing in for one accounts.add stored.
      await ctx.db.insert("accounts", {
        cornerId: room.cornerId,
        roomId,
        pile: "public",
        seat: "walker",
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        movementKey: "roosevelt-w:LEFT",
        monthBucket: "2026-12",
        engine: "typed",
        status: "published",
        parseVersion: 1,
        kernelHash: "0".repeat(64),
      });
    });
    await t.mutation(internal.rooms.expire, { roomId });
    const row = await roomRow(t, roomId);
    expect(row).not.toBeNull();
    expect(row?.live).toBeUndefined();
  });
});

describe("rooms.watchdog", () => {
  it("labels a session that closed with no final turn and clears its words", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car turning",
      progress: 0.3,
      engine: "voice",
    });
    vi.setSystemTime(NOW + WATCHDOG_DELAY_MS);
    await t.mutation(internal.rooms.watchdog, { roomId, mintedAt: NOW });
    const live = (await roomRow(t, roomId))?.live;
    expect(live?.ended).toBe("NO_FINAL_TURN");
    expect(live?.words).toBe("");
  });

  it("leaves a room alone while partials are still arriving from a newer session", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    vi.setSystemTime(NOW + WATCHDOG_DELAY_MS - 2_000);
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a bus",
      progress: 0.1,
      engine: "voice",
    });
    vi.setSystemTime(NOW + WATCHDOG_DELAY_MS);
    await t.mutation(internal.rooms.watchdog, { roomId, mintedAt: NOW });
    const live = (await roomRow(t, roomId))?.live;
    expect(live?.ended).toBeUndefined();
    expect(live?.words).toBe("a bus");
  });

  it("leaves a room alone when an account landed after the mint", async () => {
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    vi.setSystemTime(NOW + 10_000);
    await t.run(async (ctx) => {
      await ctx.db.patch("rooms", roomId, {
        live: {
          words: "",
          fromLeg: "roosevelt-w",
          movement: "LEFT",
          progress: 1,
          engine: "voice",
          updatedAt: NOW + 10_000,
          landed: {
            accountId: await ctx.db.insert("accounts", {
              cornerId: (await ctx.db.get("rooms", roomId))!.cornerId,
              roomId,
              pile: "public",
              seat: "walker",
              fromLeg: "roosevelt-w",
              movement: "LEFT",
              movementKey: "roosevelt-w:LEFT",
              monthBucket: "2026-12",
              engine: "voice",
              status: "published",
              parseVersion: 1,
              kernelHash: "0".repeat(64),
            }),
            matchCount: 1,
            stamp: "MATCH",
            basis: "records",
            held: false,
          },
        },
      });
    });
    const before = (await roomRow(t, roomId))?.live;
    await t.mutation(internal.rooms.watchdog, { roomId, mintedAt: NOW });
    expect((await roomRow(t, roomId))?.live).toEqual(before);
  });

  it("is armed by a token mint for the room and fires 200 seconds later", async () => {
    expect(WATCHDOG_DELAY_MS).toBe(200_000);
    vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-test-key-not-real");
    vi.stubEnv("SW_PAUSE", "");
    vi.stubEnv("SW_DAILY_USD_CAP", "5");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "tok-test" }), { status: 200 })),
    );
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car",
      progress: 0.1,
      engine: "voice",
    });
    expect((await t.action(api.speech.mintToken, { keyHash: KEY, roomId })).ok).toBe(true);
    // A second short of 200 s nothing has run; a second past it the room is labelled. (The
    // test clock drifts a few ms per commit, so the edges are a second wide.)
    vi.advanceTimersByTime(WATCHDOG_DELAY_MS - 1000);
    await t.finishInProgressScheduledFunctions();
    expect((await roomRow(t, roomId))?.live?.ended).toBeUndefined();
    vi.advanceTimersByTime(2000);
    await t.finishInProgressScheduledFunctions();
    expect((await roomRow(t, roomId))?.live?.ended).toBe("NO_FINAL_TURN");
  });

  it("a mint for a room this device does not own is refused and arms nothing", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-test-key-not-real");
    vi.stubEnv("SW_PAUSE", "");
    vi.stubEnv("SW_DAILY_USD_CAP", "5");
    const fetch = vi.fn(async () => new Response(JSON.stringify({ token: "tok-test" })));
    vi.stubGlobal("fetch", fetch);
    const t = setup();
    await seedCorner(t);
    const { roomId } = await t.mutation(api.rooms.open, {
      cornerSlug: SLUG,
      keyHash: KEY,
      kind: "public",
    });
    expect(await refusal(t.action(api.speech.mintToken, { keyHash: OTHER_KEY, roomId }))).toBe(
      "WRONG_KEY",
    );
    expect(fetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WATCHDOG_DELAY_MS);
    await t.finishInProgressScheduledFunctions();
    expect((await roomRow(t, roomId))?.live).toBeUndefined();
  });
});

describe("live words lifetime", () => {
  /** TEST DATA. Parses as a car from Roosevelt turning left onto Halsted. */
  const LEFT_TEXT =
    "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";

  async function push(t: T, roomId: Id<"rooms">, words: string, engine: "voice" | "typed" | "tap") {
    return await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words,
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.5,
      engine,
    });
  }

  /** Moves the clock and runs whatever the scheduler has due. */
  async function after(t: T, ms: number) {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  }

  /** Clear jobs still waiting to run. */
  async function pendingClears(t: T) {
    return await t.run(async (ctx) => {
      const jobs = await ctx.db.system.query("_scheduled_functions").collect();
      return jobs.filter((j) => j.name.endsWith("clearQuietWords") && j.state.kind === "pending")
        .length;
    });
  }

  async function clearGenOf(t: T, roomId: Id<"rooms">) {
    return (await roomRow(t, roomId))?.live?.clearGen;
  }

  async function openAt(t: T) {
    await seedCorner(t);
    return (await t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash: KEY, kind: "public" }))
      .roomId;
  }

  it("saves typed and tap accounts when the speech service is unreachable or times out", async () => {
    vi.stubEnv("SW_PAUSE", "");
    vi.stubEnv("SW_DAILY_USD_CAP", "5");
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-data-only");
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const slow of [false, true]) {
      const t = setup();
      const roomId = await openAt(t);
      let signalStart!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStart = resolve;
      });
      const request = vi.fn(async (_url: string, { signal }: RequestInit) => {
        signalStart();
        if (!slow) throw new TypeError("offline");
        return new Promise<never>((_, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("timeout")));
        });
      });
      vi.stubGlobal("fetch", request);
      const mint = t.action(api.speech.mintToken, { keyHash: KEY, roomId });
      await started;
      if (slow) await vi.advanceTimersByTimeAsync(5000);
      expect(await mint).toEqual({ ok: false, reason: "UPSTREAM" });
      for (const engine of ["typed", "tap"] as const) {
        expect(await push(t, roomId, "", engine)).toEqual({ written: true });
        const { accountId } = await t.mutation(api.accounts.add, {
          roomId,
          keyHash: KEY,
          text: LEFT_TEXT,
          engine,
          consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
        });
        expect((await roomRow(t, roomId))?.live).toMatchObject({ engine, landed: { accountId } });
      }
      expect(request).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses partials while SW_PAUSE=1 and keeps room reads open", async () => {
    const t = setup();
    const roomId = await openAt(t);
    vi.stubEnv("SW_PAUSE", "1");
    expect(await refusal(push(t, roomId, "a car turning left", "voice"))).toBe("PAUSED");
    expect(await pendingClears(t)).toBe(0);
    expect(await t.query(api.rooms.current, { roomId, keyHash: KEY })).toMatchObject({
      _id: roomId,
      live: null,
    });
    expect((await t.query(api.corners.live, { slug: SLUG, roomId }))?.room?._id).toBe(roomId);
  });

  it("refuses account adds while SW_PAUSE=1 without saving an account or consent", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car on Roosevelt turning left", "typed");
    vi.stubEnv("SW_PAUSE", "1");
    const save = () =>
      t.mutation(api.accounts.add, {
        roomId,
        keyHash: KEY,
        text: LEFT_TEXT,
        engine: "typed",
        consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
      });
    expect(await refusal(save())).toBe("PAUSED");
    expect(await t.run((ctx) => ctx.db.query("accounts").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("consents").collect())).toEqual([]);
    await after(t, LIVE_WORDS_MS + 1000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("");
    vi.stubEnv("SW_PAUSE", "0");
    expect((await save()).held).toBe(false);
  });

  it("clears the words the moment the person stops, and keeps the leg and turn for the save", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car turning left", "voice");
    expect(
      await refusal(t.mutation(api.rooms.stop, { roomId, keyHash: OTHER_KEY, reason: "STOPPED" })),
    ).toBe("WRONG_KEY");
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning left");
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
    expect((await roomRow(t, roomId))?.live).toMatchObject({
      words: "",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      ended: "STOPPED",
    });
  });

  it("clears the words and what was read from them when the person cancels", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car turning left", "typed");
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "CANCELLED" });
    const live = (await roomRow(t, roomId))?.live;
    expect(live).toMatchObject({ words: "", ended: "CANCELLED" });
    expect(live?.fromLeg).toBeUndefined();
    expect(live?.movement).toBeUndefined();
  });

  it.each(["CANCELLED", "STOPPED"] as const)(
    "keeps the entire landed result when %s arrives after Save",
    async (reason) => {
      const t = setup();
      const roomId = await openAt(t);
      await push(t, roomId, LEFT_TEXT, "typed");
      const { accountId } = await t.mutation(api.accounts.add, {
        roomId,
        keyHash: KEY,
        text: LEFT_TEXT,
        engine: "typed",
        consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
      });
      const before = (await roomRow(t, roomId))?.live;
      expect(before?.landed?.accountId).toBe(accountId);
      await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason });
      expect((await roomRow(t, roomId))?.live).toEqual(before);
    },
  );

  it("clears the words when an account lands", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car on Roosevelt turning left", "typed");
    await t.mutation(api.accounts.add, {
      roomId,
      keyHash: KEY,
      text: LEFT_TEXT,
      engine: "typed",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
    });
    const room = await roomRow(t, roomId);
    expect(room?.live?.words).toBe("");
    expect(JSON.stringify(room)).not.toContain("turning");
  });

  it("clears the words LIVE_WORDS_MS after the last partial, whatever the engine", async () => {
    expect(LIVE_WORDS_MS).toBe(15_000);
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car", "typed");
    await after(t, 10_000);
    await push(t, roomId, "a car turning", "typed");
    // 15 s after the first partial, the second is only 5 s old: the words stay.
    await after(t, 6_000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning");
    // 15 s after the second, they are gone; the leg and turn stay for the save.
    await after(t, 10_000);
    expect((await roomRow(t, roomId))?.live).toMatchObject({
      words: "",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    });
    // A later partial starts a new clock.
    await push(t, roomId, "a car turning left", "voice");
    await after(t, LIVE_WORDS_MS + 1_000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("");
  });

  it("a partial just before the watchdog runs is cleared, and the session labelled, by the next check", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await t.run(async (ctx) => {
      await ctx.scheduler.runAfter(WATCHDOG_DELAY_MS, internal.rooms.watchdog, {
        roomId,
        mintedAt: NOW,
      });
    });
    await after(t, WATCHDOG_DELAY_MS - 1_000);
    await push(t, roomId, "a bus turning", "voice");
    await after(t, 2_000);
    // Still talking when the watchdog ran: nothing is labelled yet, and it checks again.
    expect((await roomRow(t, roomId))?.live).toMatchObject({ words: "a bus turning" });
    expect((await roomRow(t, roomId))?.live?.ended).toBeUndefined();
    await after(t, LIVE_WORDS_MS);
    expect((await roomRow(t, roomId))?.live).toMatchObject({
      words: "",
      ended: "NO_FINAL_TURN",
    });
  });

  it("an expired room keeps no words, with or without an account", async () => {
    const t = setup();
    await seedCorner(t);
    const rooms = [];
    for (const keyHash of [KEY, OTHER_KEY]) {
      rooms.push(
        (await t.mutation(api.rooms.open, { cornerSlug: SLUG, keyHash, kind: "public" })).roomId,
      );
    }
    const [kept, dropped] = rooms;
    await t.run(async (ctx) => {
      const room = await ctx.db.get("rooms", kept);
      if (room === null) throw new Error("test setup: no room");
      // A TEST DATA account standing in for one accounts.add stored.
      await ctx.db.insert("accounts", {
        cornerId: room.cornerId,
        roomId: kept,
        pile: "public",
        seat: "walker",
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        movementKey: "roosevelt-w:LEFT",
        monthBucket: "2026-12",
        engine: "typed",
        status: "published",
        parseVersion: 1,
        kernelHash: "0".repeat(64),
      });
    });
    vi.setSystemTime(NOW + ROOM_TTL_MS - 5_000);
    for (const [roomId, keyHash] of [
      [kept, KEY],
      [dropped, OTHER_KEY],
    ] as const) {
      await t.mutation(api.rooms.pushPartial, {
        roomId,
        keyHash,
        words: "a van turning right",
        progress: 0.2,
        engine: "voice",
      });
    }
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await roomRow(t, dropped)).toBeNull();
    const row = await roomRow(t, kept);
    expect(row).not.toBeNull();
    expect(row?.live).toBeUndefined();
    expect(JSON.stringify(row)).not.toContain("van");
  });
  it("five stop-then-partial cycles leave one clear chain, and the words still clear 15 s after the last partial", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car", "voice");
    for (let i = 0; i < 5; i++) {
      await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
      await push(t, roomId, "a car turning", "voice");
    }
    // Six clears were armed, one for each time the words went from none to some.
    expect(await pendingClears(t)).toBe(6);
    // Partials keep coming, so each job that runs finds the words fresh.
    await after(t, 10_000);
    await push(t, roomId, "a car turning left", "voice");
    await after(t, 6_000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning left");
    // Only the newest session's job checks again; the five older ones ended.
    expect(await pendingClears(t)).toBe(1);
    // 14 s after the last partial the words show; 16 s after, they are gone and nothing waits.
    await after(t, 8_000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning left");
    await after(t, 2_000);
    expect((await roomRow(t, roomId))?.live?.words).toBe("");
    expect(await pendingClears(t)).toBe(0);
  });

  it("a clear job from an older session ends at once and schedules nothing", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car", "voice");
    const first = await clearGenOf(t, roomId);
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
    await push(t, roomId, "a car turning", "voice");
    const second = await clearGenOf(t, roomId);
    if (first === undefined || second === undefined) throw new Error("no clear counter");
    expect(Number.isInteger(first)).toBe(true);
    expect(second).toBe(first + 1);

    const waiting = await pendingClears(t);
    await t.mutation(internal.rooms.clearQuietWords, { roomId, gen: first });
    expect(await pendingClears(t)).toBe(waiting);
    // The current session's job, run at the same moment, checks again.
    await t.mutation(internal.rooms.clearQuietWords, { roomId, gen: second });
    expect(await pendingClears(t)).toBe(waiting + 1);
    expect((await roomRow(t, roomId))?.live?.words).toBe("a car turning");
  });

  it("every write of the live block keeps the clear counter, so a new session never reuses one", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await push(t, roomId, "a car", "typed");
    const first = await clearGenOf(t, roomId);
    if (first === undefined) throw new Error("no clear counter");
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
    expect(await clearGenOf(t, roomId)).toBe(first);

    await push(t, roomId, "a car on Roosevelt turning left", "typed");
    expect(await clearGenOf(t, roomId)).toBe(first + 1);
    await t.mutation(api.accounts.add, {
      roomId,
      keyHash: KEY,
      text: LEFT_TEXT,
      engine: "typed",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: true },
    });
    expect(await clearGenOf(t, roomId)).toBe(first + 1);

    await push(t, roomId, "a bus", "voice");
    expect(await clearGenOf(t, roomId)).toBe(first + 2);
    // A partial that writes no words carries the counter.
    await after(t, 1_000);
    await push(t, roomId, "", "voice");
    expect(await clearGenOf(t, roomId)).toBe(first + 2);
    await after(t, 1_000);
    await push(t, roomId, "a bus turning", "voice");
    expect(await clearGenOf(t, roomId)).toBe(first + 3);
    // The clear itself, then the watchdog's label.
    await after(t, LIVE_WORDS_MS + 1_000);
    expect((await roomRow(t, roomId))?.live).toMatchObject({ words: "", clearGen: first + 3 });
    await t.mutation(internal.rooms.watchdog, { roomId, mintedAt: NOW });
    expect((await roomRow(t, roomId))?.live).toMatchObject({
      ended: "NO_FINAL_TURN",
      clearGen: first + 3,
    });
  });

  it("a watchdog that fires after the room expired leaves the room as expire left it", async () => {
    const t = setup();
    const roomId = await openAt(t);
    await t.run(async (ctx) => {
      const room = await ctx.db.get("rooms", roomId);
      if (room === null) throw new Error("test setup: no room");
      // A TEST DATA account standing in for one accounts.add stored.
      await ctx.db.insert("accounts", {
        cornerId: room.cornerId,
        roomId,
        pile: "public",
        seat: "walker",
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        movementKey: "roosevelt-w:LEFT",
        monthBucket: "2026-12",
        engine: "typed",
        status: "published",
        parseVersion: 1,
        kernelHash: "0".repeat(64),
      });
    });
    await push(t, roomId, "a van", "voice");
    vi.setSystemTime(NOW + ROOM_TTL_MS + 1_000);
    await t.mutation(internal.rooms.expire, { roomId });
    expect((await roomRow(t, roomId))?.live).toBeUndefined();
    // A mint 100 s before expiry arms a watchdog that runs 100 s after it.
    await t.mutation(internal.rooms.watchdog, { roomId, mintedAt: NOW + ROOM_TTL_MS - 100_000 });
    const row = await roomRow(t, roomId);
    expect(row).not.toBeNull();
    expect(row?.live).toBeUndefined();
  });
});

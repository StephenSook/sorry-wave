// Tests for accounts (convex/accounts.ts). Every sentence below is TEST DATA written for these
// tests, not anyone's account; the name "Jordan Avery", the plate and the 555-01xx phone
// number are invented. Rooms, device keys and the accounts inserted by hand are TEST DATA too.
// The Chicago crash rows are the committed City of Chicago snapshot
// (data/snapshots/chi-halsted-roosevelt/records.json); the Georgia corner has no rows here. The
// three New York rows are from the committed NYC snapshot.
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  ACCOUNT_DAILY_PER_PILE,
  ACCOUNT_HELD_DAILY_PER_PILE,
  rateLimiter as limits,
} from "./limits";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { approachLabel, heardLine, readAt } from "./photonText";
import { MAX_TEXT_CHARS } from "./rooms";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { keyListSha256 } from "../data/record-checks.mjs";
import { loadCorner } from "../scripts/seed-core.mjs";

const CHI = "chi-halsted-roosevelt";
const CHI_SHA = "7748f1ebc4bdbd3782e37495af9053e2724c7b9542ed4e71374f96e2720c7b3b";
const NYC = "nyc-atlantic-flatbush";
const GA = "ga-chastain-frey";
const GA_SHA = "42badfed6105fdeb3a82710a4acc511762cba54654a4db284ac0abd231217fbd";
const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);
/** TEST DATA device key hashes, one per number, as a person rotating keys would send. */
const device = (i: number) => (i + 1).toString(16).padStart(64, "0");
const NOW = Date.UTC(2026, 11, 17, 15, 0);

/** TEST DATA. Parses as a car from Roosevelt turning right onto Halsted (either approach). */
const RIGHT_TEXT =
  "A car on Roosevelt turning right onto Halsted almost hit me while I was walking.";
/** TEST DATA. The same, turning left. */
const LEFT_TEXT = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
/** TEST DATA. A full name, a plate, a phone number and a time around a left turn. */
const PII_TEXT =
  "My name is Jordan Avery, plate ABC1234, call me at 312-555-0147. At 8:42 a car on " +
  "Roosevelt turning left onto Halsted almost hit me.";
const PII = ["Jordan", "Avery", "ABC1234", "312-555-0147", "555-0147", "8:42"];
/** TEST DATA. Places on one approach only: chastain-e, right onto frey-nw. */
const GA_TEXT =
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the " +
  "crosswalk because I couldn't see them.";

const PUBLIC = { publicCorner: true, storeWords: false, trainingDisclosed: true };
const KEEP_WORDS = { publicCorner: true, storeWords: true, trainingDisclosed: true };
const PRIVATE = { publicCorner: false, storeWords: true, trainingDisclosed: true };

interface SnapshotRow {
  sourceKey: string;
  date: string;
  x: number;
  y: number;
  collisionType: string | null;
  vehicles: { leg: string | null; maneuver: never; onRed?: boolean }[];
  pedBike: boolean | null;
}

const CHI_ROWS = JSON.parse(
  readFileSync(new URL(`../data/snapshots/${CHI}/records.json`, import.meta.url), "utf8"),
) as SnapshotRow[];

const NYC_ROWS = JSON.parse(
  readFileSync(new URL(`../data/snapshots/${NYC}/records.json`, import.meta.url), "utf8"),
) as SnapshotRow[];

/** TEST DATA. One vehicle of a crash record. */
const v = (leg: string, maneuver: string) => ({ leg, maneuver: maneuver as never });

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
type T = ReturnType<typeof setup>;

/** rowCount and keysSha256 for upsertCorner, bound to the key list finishRecords will get. */
async function keyList(keys: readonly string[]) {
  return { rowCount: keys.length, keysSha256: await keyListSha256(keys) };
}

/** The judge-door corner (data/corners/chi-halsted-roosevelt.json) with the given real rows. */
async function seedChicago(t: T, rows: SnapshotRow[] = CHI_ROWS) {
  await t.mutation(internal.seed.upsertCorner, {
    slug: CHI,
    city: "Chicago, IL",
    radiusM: 40,
    legs: [
      { legId: "roosevelt-e", name: "West Roosevelt Road", bearingDeg: 89.1 },
      { legId: "halsted-s", name: "South Halsted Street", bearingDeg: 178.8 },
      { legId: "roosevelt-w", name: "West Roosevelt Road", bearingDeg: 268.8 },
      { legId: "halsted-n", name: "South Halsted Street", bearingDeg: 359.1 },
    ],
    snapshotSha256: CHI_SHA,
    windowStart: "2015-08-29",
    windowEnd: "2026-11-18",
    retrievedAt: "2026-12-16T04:39:52Z",
    ...(await keyList(rows.map((r) => r.sourceKey))),
  });
  await t.mutation(internal.seed.upsertRecords, {
    slug: CHI,
    snapshotSha256: CHI_SHA,
    fileSha256: CHI_SHA,
    records: rows,
  });
  await t.mutation(internal.seed.finishRecords, {
    slug: CHI,
    snapshotSha256: CHI_SHA,
    sourceKeys: rows.map((r) => r.sourceKey),
  });
}

/** Atlantic Ave x Flatbush Ave, from its own committed files, with only the given rows. */
async function seedNewYork(t: T, rows: SnapshotRow[]) {
  const { cornerArgs } = loadCorner(NYC, { dataDir: "data", privateDir: "none" });
  const { createOnly, ...corner } = cornerArgs as Record<string, unknown>;
  void createOnly;
  const snapshotSha256 = corner.snapshotSha256 as string;
  const sourceKeys = rows.map((r) => r.sourceKey);
  await t.mutation(internal.seed.upsertCorner, {
    ...(corner as Parameters<typeof t.mutation<typeof internal.seed.upsertCorner>>[1]),
    ...(await keyList(sourceKeys)),
  });
  await t.mutation(internal.seed.upsertRecords, {
    slug: NYC,
    snapshotSha256,
    fileSha256: snapshotSha256,
    records: rows,
  });
  await t.mutation(internal.seed.finishRecords, { slug: NYC, snapshotSha256, sourceKeys });
}

/** Chastain Rd x Frey Rd (data/corners/ga-chastain-frey.json), drawn with dots, no rows. */
async function seedGeorgia(t: T) {
  await t.mutation(internal.seed.upsertCorner, {
    slug: GA,
    city: "Kennesaw, GA",
    radiusM: 40,
    legs: [
      { legId: "chastain-e", name: "Chastain Road", bearingDeg: 68.2 },
      { legId: "barrett-lakes-se", name: "Barrett Lakes Boulevard", bearingDeg: 149.3 },
      { legId: "chastain-sw", name: "Chastain Road", bearingDeg: 234.8 },
      { legId: "frey-nw", name: "Frey Road", bearingDeg: 319.2 },
    ],
    snapshotSha256: GA_SHA,
    windowStart: "2023-12-18",
    windowEnd: "2026-11-17",
    retrievedAt: "2026-12-16T01:12:30Z",
    ...(await keyList([])),
  });
  await t.mutation(internal.seed.finishRecords, {
    slug: GA,
    snapshotSha256: GA_SHA,
    sourceKeys: [],
  });
}

async function openRoom(
  t: T,
  kind: "public" | "judge" = "public",
  keyHash: string = KEY,
  cornerSlug: string = CHI,
) {
  return (await t.mutation(api.rooms.open, { cornerSlug, keyHash, kind })).roomId;
}

/** The client's reading, sent the way the page sends it: a partial on the room. */
async function claim(
  t: T,
  roomId: Id<"rooms">,
  fromLeg: string,
  movement: "LEFT" | "RIGHT" | "STRAIGHT",
  keyHash: string = KEY,
) {
  vi.setSystemTime(Date.now() + 1000);
  await t.mutation(api.rooms.pushPartial, {
    roomId,
    keyHash,
    words: "",
    fromLeg,
    movement,
    progress: 0.9,
    engine: "typed",
  });
}

async function add(
  t: T,
  roomId: Id<"rooms">,
  text: string,
  consent: typeof PUBLIC = PUBLIC,
  extra: {
    words?: string;
    keyHash?: string;
    fromLeg?: string;
    movement?: "LEFT" | "RIGHT" | "STRAIGHT";
    clientVersion?: number;
  } = {},
) {
  const saved = await t.mutation(api.accounts.add, {
    roomId,
    keyHash: extra.keyHash ?? KEY,
    text,
    ...(extra.words === undefined ? {} : { words: extra.words }),
    ...(extra.fromLeg === undefined ? {} : { fromLeg: extra.fromLeg }),
    ...(extra.movement === undefined ? {} : { movement: extra.movement }),
    ...(extra.clientVersion === undefined ? {} : { clientVersion: extra.clientVersion }),
    engine: "typed",
    consent,
  });
  // These assertions cover counts after the scheduled clerk has run.
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  return saved;
}

async function accountRows(t: T): Promise<Doc<"accounts">[]> {
  return await t.run(async (ctx) => await ctx.db.query("accounts").collect());
}

async function everyRow(t: T): Promise<string> {
  return JSON.stringify(
    await t.run(async (ctx) => ({
      accounts: await ctx.db.query("accounts").collect(),
      consents: await ctx.db.query("consents").collect(),
      rooms: await ctx.db.query("rooms").collect(),
    })),
  );
}

async function neighboursPublic(t: T, slug: string = CHI): Promise<number> {
  const live = await t.query(api.corners.live, { slug });
  if (live === null) throw new Error("test setup: no corner");
  return live.neighboursPublic;
}

/** The data of the ConvexError a call rejected with. */
async function refusalData(call: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ConvexError) return error.data as Record<string, unknown>;
    throw error;
  }
  throw new Error("the call was not refused");
}
async function refusal(call: Promise<unknown>): Promise<unknown> {
  return (await refusalData(call)).code;
}

beforeEach(() => {
  vi.stubEnv("SW_CLERK_MODE", "bypass");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // The rate limiter starts each fixed window at a random point in its period when no start
  // is configured. Pin it to "now" so every window in a test runs its full length.
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("accounts.add: rooms and piles", () => {
  it("an account added in a judge room adds 0 to neighboursPublic; one in a public room adds 1", async () => {
    const t = setup();
    await seedChicago(t);
    const judgeRoom = await openRoom(t, "judge");
    await claim(t, judgeRoom, "roosevelt-w", "LEFT");
    await add(t, judgeRoom, LEFT_TEXT);
    expect(await neighboursPublic(t)).toBe(0);
    expect((await accountRows(t))[0].pile).toBe("judge");

    const publicRoom = await openRoom(t, "public", OTHER_KEY);
    await claim(t, publicRoom, "roosevelt-w", "LEFT", OTHER_KEY);
    await add(t, publicRoom, LEFT_TEXT, PUBLIC, { keyHash: OTHER_KEY });
    expect(await neighboursPublic(t)).toBe(1);
  });

  it("refuses a text-thread account from the browser: only a thread's YES makes one", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const before = await everyRow(t);
    await expect(
      t.mutation(api.accounts.add, {
        roomId,
        keyHash: KEY,
        text: LEFT_TEXT,
        engine: "thread" as "typed",
        consent: PUBLIC,
      }),
    ).rejects.toThrow(/Validator error.*thread/);
    expect(await everyRow(t)).toBe(before);
  });

  it("refuses a wrong key hash and stores nothing", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const before = await everyRow(t);
    expect(await refusal(add(t, roomId, LEFT_TEXT, PUBLIC, { keyHash: OTHER_KEY }))).toBe(
      "WRONG_KEY",
    );
    expect(await everyRow(t)).toBe(before);
    expect(await accountRows(t)).toEqual([]);
  });

  it("refuses an add to an expired room", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const room = await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
    vi.setSystemTime(room?.expiresAt ?? Number.NaN);
    expect(await refusal(add(t, roomId, LEFT_TEXT))).toBe("EXPIRED");
    expect(await accountRows(t)).toEqual([]);
  });

  it("refuses the 6th add from one device inside 10 minutes, and takes one after", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    // One a minute, so the corner's own cap (3 a minute) is never what refuses.
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(NOW + i * 61_000);
      await claim(t, roomId, "roosevelt-w", "LEFT");
      await add(t, roomId, LEFT_TEXT);
    }
    vi.setSystemTime(NOW + 5 * 61_000);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const sixth = await refusalData(add(t, roomId, LEFT_TEXT));
    expect(sixth.code).toBe("SLOW_DOWN");
    expect(sixth.retryAfterMs).toBeGreaterThan(0);
    expect(await accountRows(t)).toHaveLength(5);

    vi.setSystemTime(NOW + 10 * 60 * 1000 + 1000);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, LEFT_TEXT);
    expect(await accountRows(t)).toHaveLength(6);
  });

  it("tells every screen on the room what landed, with the words cleared", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await t.mutation(api.rooms.pushPartial, {
      roomId,
      keyHash: KEY,
      words: "a car on Roosevelt turning left",
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 0.8,
      engine: "voice",
    });
    const result = await add(t, roomId, LEFT_TEXT);
    expect((await t.query(api.rooms.current, { roomId, keyHash: KEY }))?.live?.words).toBe("");
    const live = (await t.query(api.corners.live, { slug: CHI, roomId }))?.room?.live;
    expect(live).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 1,
      engine: "typed",
      landed: {
        accountId: result.accountId,
        matchCount: result.matchCount,
        stamp: result.stamp,
        basis: "records",
      },
    });
  });
});

describe("accounts.add: flood limits", () => {
  /** One TEST DATA account from a new device key in a new room at the corner. */
  async function addAs(
    t: T,
    keyHash: string,
    slug: string = CHI,
    kind: "public" | "judge" = "public",
    consent: typeof PUBLIC = PUBLIC,
  ) {
    const roomId = await openRoom(t, kind, keyHash, slug);
    if (slug === CHI) await claim(t, roomId, "roosevelt-w", "LEFT", keyHash);
    return add(t, roomId, slug === CHI ? LEFT_TEXT : GA_TEXT, consent, { keyHash });
  }

  /** Uses up what is left of the site's daily bucket for a pile, as a long flood would. */
  async function useUpDaily(t: T, pile: "public" | "judge", alreadyCounted: number) {
    await t.run(async (ctx) => {
      const used = await limits.limit(ctx, "accountDaily", {
        key: pile,
        count: ACCOUNT_DAILY_PER_PILE - alreadyCounted,
      });
      if (!used.ok) throw new Error("test setup: the daily bucket was already in use");
    });
  }

  async function statusOf(t: T, accountId: Id<"accounts">) {
    return (await t.run(async (ctx) => await ctx.db.get("accounts", accountId)))?.status;
  }

  async function matchIds(
    t: T,
    pile: "public" | "judge" = "public",
    where: { cornerSlug: string; fromLeg: string; movement: "LEFT" | "RIGHT" } = {
      cornerSlug: CHI,
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    },
  ) {
    const rows = await t.query(api.accounts.matches, { ...where, pile });
    return (rows ?? []).map((r) => r.accountId);
  }

  /** Uses up what is left of a pile's held cap, as a long flood of uncounted accounts would. */
  async function useUpHeldDaily(t: T, pile: "public" | "judge", alreadyHeld: number) {
    await t.run(async (ctx) => {
      const used = await limits.limit(ctx, "accountHeldDaily", {
        key: pile,
        count: ACCOUNT_HELD_DAILY_PER_PILE - alreadyHeld,
      });
      if (!used.ok) throw new Error("test setup: the held bucket was already in use");
    });
  }

  /** How many account and consent rows exist. */
  async function rowCounts(t: T) {
    return await t.run(async (ctx) => ({
      accounts: (await ctx.db.query("accounts").collect()).length,
      consents: (await ctx.db.query("consents").collect()).length,
    }));
  }

  it("after the corner's cap fills, a new device's add still lands, held, and the count does not rise", async () => {
    const t = setup();
    await seedChicago(t);
    await seedGeorgia(t);
    const onFile = (await t.query(api.corners.live, { slug: CHI }))?.byMovement["roosevelt-w:LEFT"];
    for (let i = 0; i < 3; i++) expect((await addAs(t, device(i))).held).toBe(false);
    expect(await neighboursPublic(t)).toBe(3);

    const fourth = await addAs(t, device(3));
    // The person still gets their result: the arrow lands and the count of records is real.
    expect(fourth).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      matchCount: onFile,
      stamp: "MATCH",
      basis: "records",
      held: true,
    });
    expect(await statusOf(t, fourth.accountId)).toBe("held");
    expect(await neighboursPublic(t)).toBe(3);
    const roomOf = (await t.run(async (ctx) => await ctx.db.get("accounts", fourth.accountId)))
      ?.roomId;
    const live = (await t.query(api.corners.live, { slug: CHI, roomId: roomOf }))?.room?.live;
    expect(live?.landed).toMatchObject({ accountId: fourth.accountId, held: true });

    // Another corner has its own cap, and a minute later this corner counts again.
    expect(await addAs(t, device(4), GA)).toMatchObject({ basis: "neighbours", held: false });
    expect(await neighboursPublic(t, GA)).toBe(1);
    vi.setSystemTime(NOW + 61_000);
    expect((await addAs(t, device(5))).held).toBe(false);
    expect(await neighboursPublic(t)).toBe(4);
  });

  it("a held account never appears in matches, and its words follow the same privacy rules", async () => {
    const t = setup();
    await seedChicago(t);
    const counted = [];
    for (let i = 0; i < 3; i++) counted.push((await addAs(t, device(i))).accountId);
    const roomId = await openRoom(t, "public", device(3));
    await claim(t, roomId, "roosevelt-w", "LEFT", device(3));
    const held = await add(t, roomId, PII_TEXT, KEEP_WORDS, { keyHash: device(3) });
    expect(held.held).toBe(true);
    const ids = await matchIds(t);
    expect(ids).toHaveLength(3);
    expect(new Set(ids)).toEqual(new Set(counted));
    expect(ids).not.toContain(held.accountId);
    // Scrubbed before it was stored, month only, exactly as a counted account.
    const stored = JSON.stringify(await everyRow(t));
    for (const piece of PII) expect(stored).not.toContain(piece);
    const row = (await accountRows(t)).find((a) => a._id === held.accountId);
    expect(row?.wordsKept).toBe(
      "My name is [name], [plate], call me at [phone]. At [time] a car on Roosevelt turning " +
        "left onto Halsted almost hit me.",
    );
    expect(row?.monthBucket).toBe("2026-12");
  });

  it("once the site's daily public bucket is used up, public accounts are held, not refused", async () => {
    const t = setup();
    await seedChicago(t);
    await seedGeorgia(t);
    await addAs(t, device(0), GA);
    await useUpDaily(t, "public", 1);
    const late = await addAs(t, device(1), GA);
    expect(late).toMatchObject({ basis: "neighbours", matchCount: 1, stamp: "MATCH", held: true });
    expect(await statusOf(t, late.accountId)).toBe("held");
    expect(await neighboursPublic(t, GA)).toBe(1);
    // The held account is not a neighbour either: the next one still matches 1, not 2.
    expect(await addAs(t, device(2), GA)).toMatchObject({ matchCount: 1, held: true });
  });

  it("a judge room still counts in its own pile once the public buckets are used up", async () => {
    const t = setup();
    await seedChicago(t);
    for (let i = 0; i < 3; i++) await addAs(t, device(i));
    await useUpDaily(t, "public", 3);
    expect((await addAs(t, device(3))).held).toBe(true);
    const judged = await addAs(t, device(4), CHI, "judge");
    expect(judged).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT", held: false });
    expect(await statusOf(t, judged.accountId)).toBe("published");
    expect(await matchIds(t, "judge")).toEqual([judged.accountId]);
    expect(await neighboursPublic(t)).toBe(3);
  });

  it("a flood of judge rooms cannot refuse a judge: over the judge caps the account is held", async () => {
    const t = setup();
    await seedChicago(t);
    for (let i = 0; i < 3; i++) await addAs(t, device(i), CHI, "judge");
    const overCorner = await addAs(t, device(3), CHI, "judge");
    expect(overCorner.held).toBe(true);
    expect(await statusOf(t, overCorner.accountId)).toBe("held");
    vi.setSystemTime(NOW + 61_000);
    await useUpDaily(t, "judge", 3);
    const overDay = await addAs(t, device(4), CHI, "judge");
    expect(overDay).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT", held: true });
    expect(await matchIds(t, "judge")).toHaveLength(3);
    expect(await neighboursPublic(t)).toBe(0);
  });

  it("an account kept off the public corner uses none of the shared buckets and is not held", async () => {
    const t = setup();
    await seedChicago(t);
    for (let i = 0; i < 3; i++) {
      const kept = await addAs(t, device(i), CHI, "public", PRIVATE);
      expect(kept.held).toBe(false);
      expect(await statusOf(t, kept.accountId)).toBe("scrubbed");
    }
    expect((await addAs(t, device(3))).held).toBe(false);
    expect(await neighboursPublic(t)).toBe(1);
  });

  it("past the held cap a held account is refused with BUSY, and nothing is written", async () => {
    const t = setup();
    await seedChicago(t);
    for (let i = 0; i < 3; i++) await addAs(t, device(i));
    expect((await addAs(t, device(3))).held).toBe(true);
    await useUpHeldDaily(t, "public", 1);
    const roomId = await openRoom(t, "public", device(4));
    await claim(t, roomId, "roosevelt-w", "LEFT", device(4));
    const before = await everyRow(t);
    const counts = await rowCounts(t);
    const refused = await refusalData(add(t, roomId, PII_TEXT, KEEP_WORDS, { keyHash: device(4) }));
    expect(refused.code).toBe("BUSY");
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(await rowCounts(t)).toEqual(counts);
    expect(await everyRow(t)).toBe(before);
    // A counted account still lands: the held cap only stops uncounted writes.
    vi.setSystemTime(NOW + 61_000);
    expect((await addAs(t, device(5))).held).toBe(false);
  });

  it("past the held cap a private account is refused too, so no uncounted write is unbounded", async () => {
    const t = setup();
    await seedChicago(t);
    await useUpHeldDaily(t, "public", 0);
    const counts = await rowCounts(t);
    expect(await refusal(addAs(t, device(0), CHI, "public", PRIVATE))).toBe("BUSY");
    expect(await rowCounts(t)).toEqual(counts);
  });

  it("the judge and public held caps are separate", async () => {
    const t = setup();
    await seedChicago(t);
    for (let i = 0; i < 3; i++) await addAs(t, device(i));
    await useUpHeldDaily(t, "public", 0);
    expect(await refusal(addAs(t, device(3)))).toBe("BUSY");
    for (let i = 4; i < 7; i++) await addAs(t, device(i), CHI, "judge");
    const judgeHeld = await addAs(t, device(7), CHI, "judge");
    expect(judgeHeld.held).toBe(true);
    await useUpHeldDaily(t, "judge", 1);
    expect(await refusal(addAs(t, device(8), CHI, "judge"))).toBe("BUSY");
  });

  it("counts, matches and neighbour match counts read published rows only, with held and removed rows present", async () => {
    const t = setup();
    await seedGeorgia(t);
    const where = { cornerSlug: GA, fromLeg: "chastain-e", movement: "RIGHT" as const };
    const counted = [];
    for (let i = 0; i < 3; i++) counted.push((await addAs(t, device(i), GA)).accountId);
    for (let i = 3; i < 6; i++) expect((await addAs(t, device(i), GA)).held).toBe(true);
    // A judge account at the same corner, and a removed public one, are not counted either.
    vi.setSystemTime(NOW + 61_000);
    await addAs(t, device(6), GA, "judge");
    const gone = await addAs(t, device(7), GA);
    expect(gone).toMatchObject({ held: false, matchCount: 3 });
    await t.mutation(api.accounts.removeMine, { accountId: gone.accountId, keyHash: device(7) });

    expect(await neighboursPublic(t, GA)).toBe(3);
    expect(new Set(await matchIds(t, "public", where))).toEqual(new Set(counted));
    // The next account's neighbours are the 3 published ones, not the 3 held or the removed.
    expect(await addAs(t, device(8), GA)).toMatchObject({ matchCount: 3, held: false });
    expect(await neighboursPublic(t, GA)).toBe(4);
  });

  it("a device over its own limit is still refused, even when its corner is full", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(NOW + i * 61_000);
      await claim(t, roomId, "roosevelt-w", "LEFT");
      await add(t, roomId, LEFT_TEXT);
    }
    vi.setSystemTime(NOW + 5 * 61_000);
    for (let i = 0; i < 3; i++) await addAs(t, device(i));
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const before = (await accountRows(t)).length;
    expect(await refusal(add(t, roomId, LEFT_TEXT))).toBe("SLOW_DOWN");
    expect(await accountRows(t)).toHaveLength(before);
    expect((await addAs(t, device(3))).held).toBe(true);
  });
});

describe("accounts.add: a crash counts under every way its vehicles moved", () => {
  it("does not say First here at Atlantic and Flatbush over three real crashes", async () => {
    // The three crashes on file where a car turned left from Flatbush's south-east side. In each,
    // another vehicle is written first, so the record is drawn under that one's movement.
    const rows = NYC_ROWS.filter((r) =>
      r.vehicles.some((v) => v.leg === "flatbush-se" && v.maneuver === "LEFT"),
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.vehicles[0]!.maneuver)).toEqual(["STRAIGHT", "STRAIGHT", "STRAIGHT"]);
    const t = setup();
    await seedNewYork(t, rows);
    const roomId = await openRoom(t, "public", KEY, NYC);
    const text = "A car on Flatbush turning left onto Atlantic almost hit me while I was walking.";
    expect(await add(t, roomId, text, PUBLIC, { fromLeg: "flatbush-se" })).toMatchObject({
      fromLeg: "flatbush-se",
      movement: "LEFT",
      stamp: "MATCH",
      matchCount: 3,
      basis: "records",
    });
  });

  it("counts a crash under the second vehicle's movement too, and once when two moved alike", async () => {
    // TEST DATA: real Chicago rows with their vehicles replaced.
    const ways: SnapshotRow["vehicles"][] = [
      [v("roosevelt-w", "STRAIGHT"), v("roosevelt-e", "LEFT")],
      [v("roosevelt-e", "LEFT"), v("roosevelt-e", "LEFT")],
      [v("roosevelt-e", "STRAIGHT")],
    ];
    const t = setup();
    await seedChicago(
      t,
      ways.map((vehicles, i) => ({ ...CHI_ROWS[i]!, vehicles })),
    );
    const roomId = await openRoom(t);
    const saved = await add(t, roomId, LEFT_TEXT, PUBLIC, { fromLeg: "roosevelt-e" });
    expect(saved).toMatchObject({ stamp: "MATCH", matchCount: 2 });
  });
});

describe("accounts.add: the server's reading wins", () => {
  it("after the person stops the session to save, the leg they chose still picks the approach", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-e", "LEFT");
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
    expect(await add(t, roomId, LEFT_TEXT)).toMatchObject({ fromLeg: "roosevelt-e" });

    // After a cancel, nothing the client read is used: the words allow two approaches.
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "CANCELLED" });
    expect(await refusal(add(t, roomId, LEFT_TEXT))).toBe("PICK_A_LEG");
  });

  it("a client that sends LEFT for text that parses RIGHT is stored as RIGHT, and the mismatch is recorded", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const result = await add(t, roomId, RIGHT_TEXT);
    expect(result).toMatchObject({ fromLeg: "roosevelt-w", movement: "RIGHT" });
    const [row] = await accountRows(t);
    expect(row).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "RIGHT",
      movementKey: "roosevelt-w:RIGHT",
      claimMismatch: { movement: "LEFT" },
    });
  });

  it("records no mismatch when the client and the server agree", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-e", "RIGHT");
    expect(await add(t, roomId, RIGHT_TEXT)).toMatchObject({
      fromLeg: "roosevelt-e",
      movement: "RIGHT",
    });
    expect((await accountRows(t))[0].claimMismatch).toBeUndefined();
  });

  it("saves the road user who moved, not the parked truck beside them", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const beside = (who: string) =>
      `${who} next to a parked truck turned left from Roosevelt onto Halsted and almost hit me.`;
    await add(t, roomId, beside("A cyclist"), KEEP_WORDS);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, beside("A car"), KEEP_WORDS);
    expect((await accountRows(t)).map((row) => row.otherParty)).toEqual(["cyclist", "vehicle"]);
  });

  it("keeps the one approach the words allow, and records the client's other leg", async () => {
    const t = setup();
    await seedGeorgia(t);
    const roomId = await openRoom(t, "public", KEY, GA);
    await claim(t, roomId, "chastain-sw", "RIGHT");
    expect(await add(t, roomId, GA_TEXT)).toMatchObject({
      fromLeg: "chastain-e",
      movement: "RIGHT",
    });
    expect((await accountRows(t))[0].claimMismatch).toEqual({ fromLeg: "chastain-sw" });
  });

  it("asks which approach when the words fit two and the client named neither", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    const refused = await refusalData(add(t, roomId, RIGHT_TEXT));
    expect(refused).toEqual({ code: "PICK_A_LEG", options: ["roosevelt-e", "roosevelt-w"] });
    await claim(t, roomId, "halsted-n", "RIGHT");
    expect((await refusalData(add(t, roomId, RIGHT_TEXT))).code).toBe("PICK_A_LEG");
    expect(await accountRows(t)).toEqual([]);
  });

  it("the leg sent with the save wins over the room's live claim, which another tab can change", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    // Another tab in this browser, on the same room, claims east just before the save.
    await claim(t, roomId, "roosevelt-e", "LEFT");
    const result = await add(t, roomId, LEFT_TEXT, PUBLIC, {
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    });
    expect(result).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT" });
    const [row] = await accountRows(t);
    expect(row).toMatchObject({ fromLeg: "roosevelt-w", movementKey: "roosevelt-w:LEFT" });
    // The room's claim was not this save's, so it is not a mismatch.
    expect(row.claimMismatch).toBeUndefined();
  });

  it("refuses a sent leg the words do not allow, or that is not on the corner, and stores nothing", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    expect(await refusalData(add(t, roomId, LEFT_TEXT, PUBLIC, { fromLeg: "halsted-n" }))).toEqual({
      code: "PICK_A_LEG",
      options: ["roosevelt-e", "roosevelt-w"],
    });
    expect(await refusal(add(t, roomId, LEFT_TEXT, PUBLIC, { fromLeg: "nowhere" }))).toBe(
      "BAD_LEG",
    );
    expect(await accountRows(t)).toEqual([]);

    // Where the words allow one approach, any other sent leg is refused too.
    await seedGeorgia(t);
    const gaRoom = await openRoom(t, "public", OTHER_KEY, GA);
    expect(
      await refusalData(
        add(t, gaRoom, GA_TEXT, PUBLIC, { fromLeg: "chastain-sw", keyHash: OTHER_KEY }),
      ),
    ).toEqual({ code: "PICK_A_LEG", options: ["chastain-e"] });
    expect(await accountRows(t)).toEqual([]);
  });

  it("refuses a save whose words now read another turn than the one confirmed, and stores nothing", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-e", "STRAIGHT");
    // The page showed a left turn from the west; the words read a right turn from there.
    expect(
      await refusalData(
        add(t, roomId, RIGHT_TEXT, PUBLIC, { fromLeg: "roosevelt-w", movement: "LEFT" }),
      ),
    ).toEqual({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" });
    expect(await accountRows(t)).toEqual([]);
    // Confirming the reading the refusal gave saves it.
    expect(
      await add(t, roomId, RIGHT_TEXT, PUBLIC, { fromLeg: "roosevelt-w", movement: "RIGHT" }),
    ).toMatchObject({ fromLeg: "roosevelt-w", movement: "RIGHT" });
    expect((await accountRows(t))[0].claimMismatch).toBeUndefined();
  });

  it("a new turn that also moves the approach is refused as a changed reading, not as a leg to pick", async () => {
    const t = setup();
    await seedChicago(t);
    await seedGeorgia(t);
    // One approach fits the new turn: the refusal names it.
    const ga = await openRoom(t, "public", KEY, GA);
    const GA_RIGHT = "a car on Chastain turned right onto Frey";
    expect(
      await refusalData(add(t, ga, GA_RIGHT, PUBLIC, { fromLeg: "chastain-sw", movement: "LEFT" })),
    ).toEqual({ code: "READING_CHANGED", fromLeg: "chastain-e", movement: "RIGHT" });
    // More than one fits and the confirmed one is not among them: the refusal lists them.
    const chi = await openRoom(t);
    expect(
      await refusalData(
        add(t, chi, RIGHT_TEXT, PUBLIC, { fromLeg: "halsted-n", movement: "LEFT" }),
      ),
    ).toEqual({
      code: "READING_CHANGED",
      options: ["roosevelt-e", "roosevelt-w"],
      movement: "RIGHT",
    });
    expect(await accountRows(t)).toEqual([]);
  });

  it("a text YES saves the reading its reply stated, and refuses one the words no longer give", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    const thread = (fromLeg: string, movement: "LEFT" | "RIGHT") =>
      t.mutation(internal.accounts.addFromThread, {
        roomId,
        keyHash: KEY,
        text: RIGHT_TEXT,
        fromLeg,
        movement,
        engine: "thread",
        consent: { publicCorner: true, storeWords: false, trainingDisclosed: false },
      });
    expect(await refusalData(thread("roosevelt-w", "LEFT"))).toEqual({
      code: "READING_CHANGED",
      fromLeg: "roosevelt-w",
      movement: "RIGHT",
    });
    expect(await refusal(thread("halsted-n", "RIGHT"))).toBe("PICK_A_LEG");
    expect(await accountRows(t)).toEqual([]);
    expect(await thread("roosevelt-w", "RIGHT")).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "RIGHT",
    });
    expect(await accountRows(t)).toHaveLength(1);
  });

  it("passes the parser's refusals through and stores nothing", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    expect(await refusal(add(t, roomId, "I was so scared standing there today."))).toBe(
      "NO_MOVEMENT",
    );
    expect(await accountRows(t)).toEqual([]);
  });
});

describe("accounts.add: match counts", () => {
  it("stamps MATCH with the crash records on file that moved the same way, counted by the kernel", async () => {
    const t = setup();
    await seedChicago(t);
    const live = await t.query(api.corners.live, { slug: CHI });
    const roomId = await openRoom(t);
    let minute = 0;
    for (const [text, movement] of [
      [LEFT_TEXT, "LEFT"],
      [RIGHT_TEXT, "RIGHT"],
    ] as const) {
      for (const leg of ["roosevelt-w", "roosevelt-e"]) {
        // One a minute, under the corner's cap of 3 a minute.
        vi.setSystemTime(NOW + minute++ * 61_000);
        await claim(t, roomId, leg, movement);
        const onFile = live?.byMovement[`${leg}:${movement}`] ?? 0;
        expect(await add(t, roomId, text)).toMatchObject({
          fromLeg: leg,
          movement,
          matchCount: onFile,
          stamp: onFile > 0 ? "MATCH" : "FIRST_HERE",
          basis: "records",
        });
      }
    }
    // Not vacuous: the judge door has left turns from Roosevelt West on file.
    expect(live?.byMovement["roosevelt-w:LEFT"]).toBeGreaterThan(0);
  });

  it("stamps FIRST_HERE when no record on file moved that way (first three real rows)", async () => {
    const t = setup();
    // roosevelt-w:STRAIGHT, halsted-s:STRAIGHT and roosevelt-w:LEFT, one each.
    await seedChicago(t, CHI_ROWS.slice(0, 3));
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    expect(await add(t, roomId, LEFT_TEXT)).toMatchObject({ matchCount: 1, stamp: "MATCH" });
    await claim(t, roomId, "roosevelt-w", "RIGHT");
    expect(await add(t, roomId, RIGHT_TEXT)).toMatchObject({
      matchCount: 0,
      stamp: "FIRST_HERE",
    });
  });

  it("stores the kernel's hash on every account", async () => {
    const t = setup();
    await seedChicago(t, CHI_ROWS.slice(0, 3));
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, LEFT_TEXT);
    expect((await accountRows(t))[0].kernelHash).toBe(KERNEL_SHA256);
  });

  it("at a corner drawn with dots, counts earlier neighbours in the same pile, never records", async () => {
    const t = setup();
    await seedGeorgia(t);
    const first = await openRoom(t, "public", KEY, GA);
    expect(await add(t, first, GA_TEXT)).toMatchObject({
      matchCount: 0,
      stamp: "FIRST_HERE",
      basis: "neighbours",
    });
    // A judge-room account at the same corner is in the other pile and does not count.
    const judge = await openRoom(t, "judge", OTHER_KEY, GA);
    expect(await add(t, judge, GA_TEXT, PUBLIC, { keyHash: OTHER_KEY })).toMatchObject({
      matchCount: 0,
      stamp: "FIRST_HERE",
    });
    expect(await add(t, first, GA_TEXT)).toMatchObject({
      matchCount: 1,
      stamp: "MATCH",
      basis: "neighbours",
    });
  });
});

describe("accounts.add: what is stored", () => {
  it("stores none of a plate, a full name, a phone number or a time, and the scrubbed words only with storeWords", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, PII_TEXT, KEEP_WORDS);
    const [row] = await accountRows(t);
    expect(row.wordsKept).toBe(
      "My name is [name], [plate], call me at [phone]. At [time] a car on Roosevelt turning " +
        "left onto Halsted almost hit me.",
    );
    const stored = await everyRow(t);
    for (const secret of PII) expect(stored).not.toContain(secret);
  });

  it("stores no words at all when the consent says not to", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, PII_TEXT, PUBLIC, { words: "a car on Roosevelt turning left" });
    const [row] = await accountRows(t);
    expect(row.wordsKept).toBeUndefined();
    const stored = await everyRow(t);
    for (const secret of [...PII, "Roosevelt turning left onto"]) {
      expect(stored).not.toContain(secret);
    }
  });

  it("stores the person's own edit of the scrubbed words, which may only remove words", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const edited = "At [time] a car on Roosevelt turning left onto Halsted almost hit me.";
    await add(t, roomId, PII_TEXT, KEEP_WORDS, { words: edited });
    expect((await accountRows(t))[0].wordsKept).toBe(edited);

    await claim(t, roomId, "roosevelt-w", "LEFT");
    expect(
      await refusal(
        add(t, roomId, PII_TEXT, KEEP_WORDS, { words: "a car turning left and Jordan saw it" }),
      ),
    ).toBe("EDIT_NOT_A_REMOVAL");
    expect(await accountRows(t)).toHaveLength(1);
  });

  it("refuses an edit that changes case, punctuation, order or a letter, and takes a real removal", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    const scrubbed =
      "My name is [name], [plate], call me at [phone]. At [time] a car on Roosevelt turning " +
      "left onto Halsted almost hit me.";
    const changed = {
      case: "AT [time] a car on Roosevelt turning left onto Halsted almost hit me.",
      punctuation: "At [time] a car on Roosevelt turning left onto Halsted almost hit me!",
      order: "At [time] car a on Roosevelt turning left onto Halsted almost hit me.",
      // U+0430, the Cyrillic small a, in place of the Latin "a".
      lookalike: "At [time] \u0430 car on Roosevelt turning left onto Halsted almost hit me.",
    };
    for (const [what, words] of Object.entries(changed)) {
      await claim(t, roomId, "roosevelt-w", "LEFT");
      expect(await refusal(add(t, roomId, PII_TEXT, KEEP_WORDS, { words })), what).toBe(
        "EDIT_NOT_A_REMOVAL",
      );
    }
    expect(await accountRows(t)).toEqual([]);

    const removed = scrubbed.replace("My name is [name], [plate], call me at [phone]. ", "");
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, PII_TEXT, KEEP_WORDS, { words: removed });
    expect((await accountRows(t))[0].wordsKept).toBe(removed);
  });

  it("scrubs the person's edit again, so a word put back is still removed", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    // "[phone]" is a token of the scrubbed text; a client cannot swap a number back in.
    expect(
      await refusal(add(t, roomId, PII_TEXT, KEEP_WORDS, { words: "call me at 312-555-0147" })),
    ).toBe("EDIT_NOT_A_REMOVAL");
    expect(await everyRow(t)).not.toContain("555-0147");
  });

  it("refuses an edit that takes out the cue a later pass needs to find a name", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    // TEST DATA. One pass leaves the name: "42-my" reads as one word. The full scrub finds it.
    const text =
      "at 8:42-my name is maria lopez and a car on Roosevelt turning left onto Halsted almost hit me.";
    // Taking out "[time]-my" is a removal from what the page showed, but it also takes out
    // "my", so scrubbing the edit no longer sees "my name is".
    const words =
      "at name is maria lopez and a car on Roosevelt turning left onto Halsted almost hit me.";
    await claim(t, roomId, "roosevelt-w", "LEFT");
    expect(await refusal(add(t, roomId, text, KEEP_WORDS, { words }))).toBe("EDIT_NOT_A_REMOVAL");
    expect(await everyRow(t)).not.toContain("maria");

    // Taken whole, the same telling stores its words with the name out.
    await add(t, roomId, text, KEEP_WORDS);
    expect((await accountRows(t))[0].wordsKept).toBe(
      "at [time]-my name is [name] and a car on Roosevelt turning left onto Halsted almost hit me.",
    );
  });

  it("takes an edit whose scrub labels more than the whole telling's did", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    // TEST DATA. "after leaving school" is not a time; with "leaving" taken out, "after
    // school" is, so the edit's scrub has a label the telling's has not. No word is added.
    const text =
      "A car on Roosevelt turning left onto Halsted almost hit me. I was walking after leaving school.";
    const words =
      "A car on Roosevelt turning left onto Halsted almost hit me. I was walking after school.";
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, text, KEEP_WORDS, { words });
    expect((await accountRows(t))[0].wordsKept).toBe(
      "A car on Roosevelt turning left onto Halsted almost hit me. I was walking [time].",
    );
  });

  it("keeps a month bucket only, never a day or minute", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    await add(t, roomId, LEFT_TEXT, KEEP_WORDS);
    const [row] = await accountRows(t);
    expect(row.monthBucket).toBe("2026-12");
    const matches = await t.query(api.accounts.matches, {
      cornerSlug: CHI,
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      pile: "public",
    });
    expect(matches).toHaveLength(1);
    expect(Object.keys(matches?.[0] ?? {}).sort()).toEqual(
      ["accountId", "engine", "monthBucket", "otherParty", "seat"].sort(),
    );
    expect(matches?.[0]).toMatchObject({ monthBucket: "2026-12", seat: "walker" });
  });
});

describe("accounts.matches and corners.live: no words", () => {
  /** TEST DATA accounts written straight to the table, one per consent and status case. */
  async function plant(t: T) {
    await t.run(async (ctx) => {
      const corner = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", CHI))
        .unique();
      if (corner === null) throw new Error("test setup: no corner");
      const roomId = await ctx.db.insert("rooms", {
        cornerId: corner._id,
        kind: "public",
        keyHash: KEY,
        expiresAt: NOW + 1000,
      });
      const cases: [string, "published" | "scrubbed" | "removed", boolean | null][] = [
        ["planted words A", "published", true],
        ["planted words B", "published", false],
        ["planted words C", "scrubbed", true],
        ["planted words D", "removed", true],
        ["planted words E", "published", null],
      ];
      for (const [wordsKept, status, storeWords] of cases) {
        const accountId = await ctx.db.insert("accounts", {
          cornerId: corner._id,
          roomId,
          pile: "public",
          seat: "walker",
          fromLeg: "roosevelt-w",
          movement: "LEFT",
          movementKey: "roosevelt-w:LEFT",
          monthBucket: "2026-12",
          engine: "typed",
          status,
          wordsKept,
          parseVersion: 1,
          kernelHash: KERNEL_SHA256,
        });
        if (storeWords !== null) {
          await ctx.db.insert("consents", {
            accountId,
            publicCorner: true,
            storeWords,
            trainingDisclosed: true,
            version: 1,
          });
        }
      }
    });
  }

  it("returns no account's words, whatever its consent or when it was saved", async () => {
    const t = setup();
    await seedChicago(t, CHI_ROWS.slice(0, 3));
    await plant(t);
    // A row saved by an older scrub that kept the day and the time.
    await t.run(async (ctx) => {
      const a = (await ctx.db.query("accounts").collect()).find(
        (r) => r.wordsKept === "planted words A",
      );
      if (a === undefined) throw new Error("test setup: no planted row A");
      await ctx.db.patch("accounts", a._id, { wordsKept: "planted words A, on Monday at noon" });
    });
    const matches = await t.query(api.accounts.matches, {
      cornerSlug: CHI,
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      pile: "public",
    });
    const json = JSON.stringify(matches);
    for (const planted of ["A", "B", "C", "D", "E"])
      expect(json).not.toContain(`planted words ${planted}`);
    expect(json).not.toContain("Monday");
    // Published accounts are listed (A, B, E); scrubbed and removed ones are not.
    expect(matches).toHaveLength(3);
  });

  it("stores no day, date or time of day for the owner, and shows the words to nobody else", async () => {
    const t = setup();
    await seedChicago(t, CHI_ROWS.slice(0, 3));
    const roomId = await openRoom(t);
    const text = `On Monday at noon, on the 17th of December, ${LEFT_TEXT}`;
    const saved = await add(t, roomId, text, KEEP_WORDS, { fromLeg: "roosevelt-w" });
    const row = (await accountRows(t)).find((a) => a._id === saved.accountId);
    if (row === undefined) throw new Error("test setup: the account was not saved");
    expect(row.status).toBe("published");
    const json = JSON.stringify(
      await t.query(api.accounts.matches, {
        cornerSlug: CHI,
        fromLeg: row.fromLeg,
        movement: row.movement,
        pile: "public",
      }),
    );
    expect(row.wordsKept).toContain("[time]");
    expect(json).not.toContain("[time]");
    expect(json).not.toContain("almost hit me");
    for (const said of ["Monday", "noon", "17th"]) {
      expect(row.wordsKept, said).not.toContain(said);
      expect(json, said).not.toContain(said);
    }
  });

  it("corners.live returns no account words at all", async () => {
    const t = setup();
    await seedChicago(t, CHI_ROWS.slice(0, 3));
    await plant(t);
    const roomId = (await accountRows(t))[0].roomId;
    const json = JSON.stringify(await t.query(api.corners.live, { slug: CHI, roomId }));
    expect(json).not.toContain("planted words");
  });

  it("returns null for a corner that does not exist", async () => {
    const t = setup();
    expect(
      await t.query(api.accounts.matches, {
        cornerSlug: "nowhere",
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        pile: "public",
      }),
    ).toBeNull();
  });
});

describe("accounts.removeMine", () => {
  it("lowers the count by 1, deletes the kept words, and refuses another device", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const { accountId } = await add(t, roomId, LEFT_TEXT, KEEP_WORDS);
    expect(await neighboursPublic(t)).toBe(1);

    expect(
      await refusal(t.mutation(api.accounts.removeMine, { accountId, keyHash: OTHER_KEY })),
    ).toBe("WRONG_KEY");
    expect(await neighboursPublic(t)).toBe(1);

    expect(await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY })).toEqual({
      removed: true,
    });
    expect(await neighboursPublic(t)).toBe(0);
    const [row] = await accountRows(t);
    expect(row.status).toBe("removed");
    expect(row.wordsKept).toBeUndefined();
    // A second removal changes nothing.
    expect(await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY })).toEqual({
      removed: false,
    });
  });

  it("takes the landed story off its room, so a big screen stops showing it", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const { accountId } = await add(t, roomId, LEFT_TEXT);
    const before = await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
    expect(before?.live?.landed?.accountId).toBe(accountId);

    await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY });
    const after = await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
    expect(after?.live?.landed).toBeUndefined();
    expect(after?.live?.ended).toBe("CANCELLED");
    expect(after?.live?.words).toBe("");
    expect(after?.live?.movement).toBeUndefined();
  });

  it("takes a story the clerk already took down off its room", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const { accountId } = await add(t, roomId, LEFT_TEXT);
    await t.run(async (ctx) => {
      await ctx.db.patch("accounts", accountId, { status: "removed", wordsKept: undefined });
    });

    expect(await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY })).toEqual({
      removed: false,
    });
    const room = await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
    expect(room?.live?.landed).toBeUndefined();
    expect(room?.live?.ended).toBe("CANCELLED");
  });

  it("leaves a newer landed story on the room when an older one is taken back", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const older = await add(t, roomId, LEFT_TEXT);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const newer = await add(t, roomId, LEFT_TEXT);

    await t.mutation(api.accounts.removeMine, { accountId: older.accountId, keyHash: KEY });
    const room = await t.run(async (ctx) => await ctx.db.get("rooms", roomId));
    expect(room?.live?.landed?.accountId).toBe(newer.accountId);
  });

  it("still works after the room has expired", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const { accountId } = await add(t, roomId, LEFT_TEXT);
    await t.mutation(internal.rooms.expire, { roomId });
    vi.setSystemTime(NOW + 2 * 24 * 60 * 60 * 1000);
    expect(await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY })).toEqual({
      removed: true,
    });
    expect(await neighboursPublic(t)).toBe(0);
  });

  it("a private account is never counted, and removing it is still allowed", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    await claim(t, roomId, "roosevelt-w", "LEFT");
    const { accountId } = await add(t, roomId, LEFT_TEXT, PRIVATE);
    expect(await neighboursPublic(t)).toBe(0);
    expect((await accountRows(t))[0].status).toBe("scrubbed");
    expect(await t.mutation(api.accounts.removeMine, { accountId, keyHash: KEY })).toEqual({
      removed: true,
    });
  });
});

describe("accounts.reading and the apps' confirm step", () => {
  /** Every document in every table of the app, to show a call wrote nothing. */
  async function everyTable(t: T): Promise<string> {
    return JSON.stringify(
      await t.run(async (ctx) => {
        const all: Record<string, unknown[]> = {};
        for (const table of Object.keys(schema.tables).sort()) {
          all[table] = await ctx.db.query(table as keyof typeof schema.tables).collect();
        }
        return all;
      }),
    );
  }

  /** The sentence a text reply gives for the same words and approach (convex/photonTurn.ts). */
  function threadLine(text: string, slug: string, fromLeg: string): string {
    const parsed = readAt(text, slug);
    if (parsed === null || parsed.kind === "refusal") throw new Error("test setup: no reading");
    return heardLine(parsed, text, slug, approachLabel(slug, fromLeg));
  }

  it("gives one choice per approach the words allow, in the text line's own sentences", async () => {
    const t = setup();
    await seedChicago(t);
    await seedGeorgia(t);
    const chi = await t.query(api.accounts.reading, { cornerSlug: CHI, text: RIGHT_TEXT });
    expect(chi).toEqual({
      kind: "read",
      movement: "RIGHT",
      choices: [
        { fromLeg: "roosevelt-e", line: "A car was turning right from the east on Roosevelt Rd." },
        { fromLeg: "roosevelt-w", line: "A car was turning right from the west on Roosevelt Rd." },
      ],
    });
    const ga = await t.query(api.accounts.reading, { cornerSlug: GA, text: GA_TEXT });
    expect(ga).toEqual({
      kind: "read",
      movement: "RIGHT",
      choices: [
        { fromLeg: "chastain-e", line: "You were turning right from the east on Chastain Rd." },
      ],
    });
    for (const [reading, text, slug] of [
      [chi, RIGHT_TEXT, CHI],
      [ga, GA_TEXT, GA],
    ] as const) {
      if (reading.kind !== "read") throw new Error("test setup: refused");
      for (const choice of reading.choices) {
        expect(choice.line).toBe(threadLine(text, slug, choice.fromLeg));
      }
    }
  });

  it("refuses with the parser's codes, caps the words like a save, and writes no document", async () => {
    const t = setup();
    await seedChicago(t);
    await openRoom(t);
    const before = await everyTable(t);
    const read = (text: string, cornerSlug: string = CHI) =>
      t.query(api.accounts.reading, { cornerSlug, text });
    expect(await read("I was so scared standing there today.")).toEqual({
      kind: "refused",
      code: "NO_MOVEMENT",
    });
    expect(await read("   ")).toEqual({ kind: "refused", code: "BAD_INPUT" });
    expect(await read(RIGHT_TEXT.padEnd(MAX_TEXT_CHARS + 1, "."))).toEqual({
      kind: "refused",
      code: "BAD_INPUT",
    });
    expect((await read(RIGHT_TEXT.padEnd(MAX_TEXT_CHARS, "."))).kind).toBe("read");
    expect(await read(RIGHT_TEXT, "no-such-corner")).toEqual({
      kind: "refused",
      code: "NO_CORNER",
    });
    expect(await read(PII_TEXT)).toMatchObject({ kind: "read", movement: "LEFT" });
    expect(await everyTable(t)).toBe(before);
  });

  it("a save from an app that confirms must carry the approach and turn the person tapped", async () => {
    const t = setup();
    await seedChicago(t);
    const roomId = await openRoom(t);
    for (const extra of [
      { clientVersion: 1 },
      { clientVersion: 1, fromLeg: "roosevelt-w" },
      { clientVersion: 1, movement: "RIGHT" as const },
      { clientVersion: 0, fromLeg: "roosevelt-w", movement: "RIGHT" as const },
      { clientVersion: 1.5, fromLeg: "roosevelt-w", movement: "RIGHT" as const },
    ]) {
      expect(await refusal(add(t, roomId, RIGHT_TEXT, PUBLIC, extra))).toBe("BAD_INPUT");
    }
    expect(await accountRows(t)).toEqual([]);
    // The server reads the words again on save, and its reading wins.
    expect(
      await refusalData(
        add(t, roomId, RIGHT_TEXT, PUBLIC, {
          clientVersion: 1,
          fromLeg: "roosevelt-w",
          movement: "LEFT",
        }),
      ),
    ).toEqual({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" });
    expect(
      await refusalData(
        add(t, roomId, RIGHT_TEXT, PUBLIC, {
          clientVersion: 1,
          fromLeg: "halsted-n",
          movement: "RIGHT",
        }),
      ),
    ).toEqual({ code: "PICK_A_LEG", options: ["roosevelt-e", "roosevelt-w"] });
    expect(await accountRows(t)).toEqual([]);
    expect(
      await add(t, roomId, RIGHT_TEXT, PUBLIC, {
        clientVersion: 1,
        fromLeg: "roosevelt-w",
        movement: "RIGHT",
      }),
    ).toMatchObject({ fromLeg: "roosevelt-w", movement: "RIGHT" });
    expect(await accountRows(t)).toHaveLength(1);
  });

  it("a save from a build that sends no client version still saves without a turn", async () => {
    const t = setup();
    await seedGeorgia(t);
    const roomId = await openRoom(t, "public", KEY, GA);
    expect(await add(t, roomId, GA_TEXT)).toMatchObject({
      fromLeg: "chastain-e",
      movement: "RIGHT",
    });
  });
});

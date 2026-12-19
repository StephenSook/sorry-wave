// The replies the iOS and Android apps decode, taken from the server's own functions and kept in
// data/native-contract/replies.json. An installed app cannot be changed, so a reply that loses a
// key one of them requires breaks it: on 2026-12-19 no Android build could open a corner, because
// corners.pile had stopped sending records[].collisionType.
//
// Three checks hold this together:
// 1. This file fails when a reply no longer equals the committed one.
// 2. This file fails when a reply lacks a key a shipped app requires (REQUIRED).
// 3. android/ and ios/ decode the committed file with their current models and with a frozen copy
//    of the shipped ones (ContractTest.kt, ContractTests.swift). Their CI runs when it changes.
// To accept a change on purpose: npx vitest run convex/nativeContract.test.ts -u
//
// TEST DATA: the words, device keys and token are invented, and the Georgia rows are SYNTHETIC.
// The Chicago rows are from the committed City of Chicago snapshot.
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema, {
  engine,
  matchBasis,
  partyKind,
  roomKind,
  seat,
  sourceKind,
  stamp,
  turnClass,
} from "./schema";
import { movementKeyOf } from "./seed";
import { modules } from "./test.setup";
import { keyListSha256 } from "../data/record-checks.mjs";
import { loadCorner } from "../scripts/seed-core.mjs";

const CHI = "chi-halsted-roosevelt";
const GA = "ga-chastain-frey";
const KEY = "a".repeat(64);
const NOW = Date.UTC(2026, 11, 17, 15, 0);
/** TEST DATA. Parses as a car from Roosevelt turning left onto Halsted (either approach). */
const WORDS = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
type T = ReturnType<typeof setup>;
type Row = {
  sourceKey: string;
  date: string;
  x: number;
  y: number;
  collisionType: string | null;
  vehicles: { leg: string | null; maneuver: "LEFT"; onRed?: boolean }[];
  pedBike: boolean | null;
};

const chiRows = JSON.parse(readFileSync(`data/snapshots/${CHI}/records.json`, "utf8")) as Row[];
/** The first Chicago crash drawn under a movement, and the first drawn under none. */
const CHI_ROWS = [
  chiRows.find((r) => movementKeyOf(r.vehicles) !== undefined)!,
  chiRows.find((r) => movementKeyOf(r.vehicles) === undefined)!,
];
const GA_ROWS: Row[] = [
  {
    sourceKey: "synthetic-ga-1",
    date: "2025-01-15T17:00:00Z",
    x: 1.5,
    y: -4,
    collisionType: "SYNTHETIC",
    vehicles: [],
    pedBike: null,
  },
];

async function seed(t: T, slug: string, records: Row[]) {
  // The corner's own committed files; "none" holds no private Georgia rows.
  const { cornerArgs } = loadCorner(slug, { dataDir: "data", privateDir: "none" });
  const { createOnly, ...corner } = cornerArgs as Record<string, unknown>;
  void createOnly;
  const snapshotSha256 = corner.snapshotSha256 as string;
  const sourceKeys = records.map((r) => r.sourceKey);
  await t.mutation(internal.seed.upsertCorner, {
    ...(corner as Parameters<typeof t.mutation<typeof internal.seed.upsertCorner>>[1]),
    rowCount: records.length,
    keysSha256: await keyListSha256(sourceKeys),
  });
  await t.mutation(internal.seed.upsertRecords, {
    slug,
    snapshotSha256,
    fileSha256: snapshotSha256,
    records,
  });
  await t.mutation(internal.seed.finishRecords, { slug, snapshotSha256, sourceKeys });
}

/** Every reply the apps decode, from one person's visit: open, speak, read back, save, remove. */
async function replies() {
  const t = setup();
  await seed(t, CHI, CHI_ROWS);
  await seed(t, GA, GA_ROWS);
  const list = await t.query(api.corners.list, {});
  const pileChicago = await t.query(api.corners.pile, { slug: CHI });
  const pileGeorgia = await t.query(api.corners.pile, { slug: GA });
  const mint = await t.action(api.speech.mintToken, { keyHash: KEY });
  vi.stubEnv("SW_PAUSE", "1");
  const mintRefused = await t.action(api.speech.mintToken, { keyHash: KEY });
  vi.stubEnv("SW_PAUSE", "");

  const opened = await t.mutation(api.rooms.open, {
    cornerSlug: CHI,
    keyHash: KEY,
    kind: "public",
  });
  const roomId = opened.roomId;
  const current = async () => await t.query(api.rooms.current, { roomId, keyHash: KEY });
  const currentEmpty = await current();
  vi.setSystemTime(NOW + 1000);
  const pushed = await t.mutation(api.rooms.pushPartial, {
    roomId,
    keyHash: KEY,
    words: WORDS,
    progress: 1,
    engine: "voice",
  });
  const currentWords = await current();
  const reading = await t.query(api.accounts.reading, { cornerSlug: CHI, text: WORDS });
  const readingRefused = await t.query(api.accounts.reading, { cornerSlug: CHI, text: "Hello." });
  if (reading.kind !== "read") throw new Error("test setup: the words were refused");
  const { fromLeg } = reading.choices[0];
  const { movement } = reading;
  const saved = await t.mutation(api.accounts.add, {
    roomId,
    keyHash: KEY,
    text: WORDS,
    fromLeg,
    movement,
    clientVersion: 1,
    engine: "voice",
    consent: { publicCorner: true, storeWords: true, trainingDisclosed: false },
  });
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  const currentLanded = await current();
  const matches = await t.query(api.accounts.matches, {
    cornerSlug: CHI,
    fromLeg,
    movement,
    pile: "public",
  });
  const live = await t.query(api.corners.live, { slug: CHI });
  const removed = await t.mutation(api.accounts.removeMine, {
    accountId: saved.accountId,
    keyHash: KEY,
  });
  return {
    list,
    pileChicago,
    pileGeorgia,
    live,
    mint,
    mintRefused,
    opened,
    pushed,
    currentEmpty,
    currentWords,
    currentLanded,
    reading,
    readingRefused,
    saved,
    matches,
    removed,
  };
}
type Replies = Awaited<ReturnType<typeof replies>>;

beforeEach(() => {
  vi.stubEnv("SW_CLERK_MODE", "bypass");
  vi.stubEnv("SW_GDOT_PUBLIC", "1");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key-not-real");
  vi.stubEnv("SW_PAUSE", "");
  vi.stubEnv("SW_DAILY_USD_CAP", "5");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ token: "test-token-not-real", expires_in_seconds: 60 })),
  );
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("the committed replies are what the server sends", async () => {
  await expect(JSON.stringify(await replies(), null, 2) + "\n").toMatchFileSnapshot(
    "../data/native-contract/replies.json",
  );
});

/**
 * The keys a shipped app cannot decode a reply without: Android versionCode 1 and 2 (Models.kt,
 * Rooms.kt and Speech.kt at 5bb16fd, every field with no default, null allowed) and iOS up to
 * build 4 (Models.swift, Room.swift and Voice.swift, every non-optional field). Never remove a
 * key here while a build that needs it can still be installed.
 */
const SUMMARY = ["slug", "title", "city", "sourceKind", "judgeDoor", "windowStart", "windowEnd"];
const CORNER = [
  ...SUMMARY,
  ...["_id", "_creationTime", "radiusM", "legs", "snapshotSha256", "attribution"],
];
const ROOM = ["_id", "cornerSlug", "kind", "expiresAt", "expired", "live"];
const REQUIRED: [string, (r: Replies) => unknown[], string[]][] = [
  ["corners.list", (r) => r.list, SUMMARY],
  ["corners.pile", (r) => [r.pileChicago, r.pileGeorgia], ["corner", "records", "rowsHidden"]],
  ["corners.pile corner", (r) => [r.pileChicago?.corner, r.pileGeorgia?.corner], CORNER],
  [
    "corners.pile corner legs",
    (r) => [...(r.pileChicago?.corner.legs ?? []), ...(r.pileGeorgia?.corner.legs ?? [])],
    ["legId", "name", "bearingDeg"],
  ],
  [
    "corners.pile records",
    (r) => [...(r.pileChicago?.records ?? []), ...(r.pileGeorgia?.records ?? [])],
    ["_id", "date", "x", "y", "collisionType"],
  ],
  ["corners.live", (r) => [r.live], ["recordsTotal", "neighboursPublic", "byMovement"]],
  ["speech.mintToken", (r) => [r.mint, r.mintRefused], ["ok"]],
  ["rooms.open", (r) => [r.opened], ["roomId", "expiresAt"]],
  ["rooms.pushPartial", (r) => [r.pushed], ["written"]],
  ["rooms.current", (r) => [r.currentEmpty, r.currentWords, r.currentLanded], ROOM],
  [
    "rooms.current live",
    (r) => [r.currentWords?.live, r.currentLanded?.live],
    ["words", "engine", "progress", "updatedAt"],
  ],
  [
    "rooms.current landed",
    (r) => [r.currentLanded?.live?.landed],
    ["accountId", "matchCount", "stamp", "basis", "held"],
  ],
  ["accounts.reading", (r) => [r.reading, r.readingRefused], ["kind"]],
  [
    "accounts.reading choices",
    (r) => (r.reading.kind === "read" ? r.reading.choices : []),
    ["fromLeg", "line"],
  ],
  [
    "accounts.add",
    (r) => [r.saved],
    ["accountId", "fromLeg", "movement", "matchCount", "stamp", "basis", "held"],
  ],
  ["accounts.matches", (r) => r.matches ?? [], ["accountId", "seat", "monthBucket", "engine"]],
  ["accounts.removeMine", (r) => [r.removed], ["removed"]],
];

it("every reply has the keys a shipped app requires", async () => {
  // Read back from the file's own text, as an app gets it: a key set to undefined is not sent.
  const sent = JSON.parse(JSON.stringify(await replies())) as Replies;
  const missing: string[] = [];
  for (const [name, pick, keys] of REQUIRED) {
    const values = pick(sent);
    expect(values.length, `${name}: nothing was checked`).toBeGreaterThan(0);
    for (const value of values) {
      for (const key of keys) {
        if (!Object.hasOwn((value ?? {}) as object, key)) missing.push(`${name}: ${key}`);
      }
    }
  }
  expect([...new Set(missing)]).toEqual([]);
});

it("every closed set of values is the one the shipped iOS app knows", () => {
  // Swift decodes these as enums with no fallback, so a new value fails the whole reply.
  const values = (set: { members: { value: string }[] }) => set.members.map((m) => m.value).sort();
  expect(values(engine)).toEqual(["replay", "tap", "thread", "typed", "voice"]);
  expect(values(turnClass)).toEqual(["LEFT", "RIGHT", "STRAIGHT", "U_TURN"]);
  expect(values(seat)).toEqual(["cyclist", "driver", "walker"]);
  expect(values(partyKind)).toEqual(["cyclist", "vehicle", "walker"]);
  expect(values(roomKind)).toEqual(["judge", "public"]);
  expect(values(sourceKind)).toEqual(["arrows", "dots"]);
  expect(values(stamp)).toEqual(["FIRST_HERE", "MATCH"]);
  expect(values(matchBasis)).toEqual(["neighbours", "records"]);
});

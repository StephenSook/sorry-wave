// The replies the iOS and Android apps decode, taken from the server's own functions and kept in
// data/native-contract/replies.json. An installed app cannot be changed, so a reply that loses a
// key one of them requires breaks it: on 2026-12-19 no Android build could open a corner, because
// corners.pile had stopped sending records[].collisionType.
//
// Three checks hold this together:
// 1. This file fails when a reply no longer equals the committed one.
// 2. This file fails when a reply is not one a shipped app can decode (SHIPPED): a key missing, or
//    a value of another type. Deploys wait for this one, so accepting a change with -u is not enough.
// 3. android/ and ios/ decode the committed file with their current models and with a frozen copy
//    of the shipped ones (ContractTest.kt, ContractTests.swift). Their CI runs when it changes.
// To accept a change on purpose: npx vitest run convex/nativeContract.test.ts -u
//
// TEST DATA: the words, device keys and token are invented, and the Georgia rows are SYNTHETIC.
// The Chicago rows are from the committed City of Chicago snapshot.
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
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
import { movementFieldsOf } from "../src/kernel/movements";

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
/**
 * The first Chicago crash drawn under a movement, the first whose vehicles moved two ways, and
 * the first drawn under none.
 */
const CHI_ROWS = [
  chiRows.find((r) => movementKeyOf(r.vehicles) !== undefined)!,
  chiRows.find((r) => movementFieldsOf(r.vehicles).otherMovements !== undefined)!,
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

/** The data of the ConvexError a call was refused with, as an app decodes it. */
async function refusal(call: Promise<unknown>): Promise<Record<string, unknown>> {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof ConvexError)) throw new Error("test setup: the call was not refused");
  return error.data as Record<string, unknown>;
}

/** Every reply the apps decode, from one person's visit: open, speak, read back, save, remove. */
async function replies() {
  const t = setup();
  await seed(t, CHI, CHI_ROWS);
  await seed(t, GA, GA_ROWS);
  // The daily refresh's dates on the Chicago corner: a good check, then a failed one.
  const at = (hours: number) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();
  await t.mutation(internal.seed.refreshChecked, { slug: CHI, at: at(28), ok: true });
  const reason = "The city's data site did not answer.";
  await t.mutation(internal.seed.refreshChecked, { slug: CHI, at: at(4), ok: false, reason });
  const list = await t.query(api.corners.list, {});
  const pileChicago = await t.query(api.corners.pile, { slug: CHI });
  const pileGeorgia = await t.query(api.corners.pile, { slug: GA });
  const pileUnknown = await t.query(api.corners.pile, { slug: "nowhere" });
  const liveUnknown = await t.query(api.corners.live, { slug: "nowhere" });

  const opened = await t.mutation(api.rooms.open, {
    cornerSlug: CHI,
    keyHash: KEY,
    kind: "public",
  });
  const roomId = opened.roomId;
  const current = async () => await t.query(api.rooms.current, { roomId, keyHash: KEY });
  const currentEmpty = await current();
  const talk = async () => await t.action(api.speech.mintToken, { roomId, keyHash: KEY });
  const mint = await talk();
  for (let i = 0; i < 2; i++) await talk();
  const mintRefused = await talk();
  const stopped = await t.mutation(api.rooms.stop, { roomId, keyHash: KEY, reason: "STOPPED" });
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
  const save = async (confirmed: { fromLeg?: string; movement?: typeof movement | "RIGHT" }) =>
    await t.mutation(api.accounts.add, {
      roomId,
      keyHash: KEY,
      text: WORDS,
      ...confirmed,
      engine: "voice",
      consent: { publicCorner: true, storeWords: true, trainingDisclosed: false },
    });
  // Android versionCode 1 saves with no leg and asks with the options it gets back.
  const refusedPickALeg = await refusal(save({}));
  const refusedReadingChanged = await refusal(save({ fromLeg, movement: "RIGHT" }));
  const saved = await save({ fromLeg, movement });
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  const currentLanded = await current();
  const matches = await t.query(api.accounts.matches, {
    cornerSlug: CHI,
    fromLeg,
    movement,
    pile: "public",
  });
  const matchesUnknown = await t.query(api.accounts.matches, {
    cornerSlug: "nowhere",
    fromLeg,
    movement,
    pile: "public",
  });
  const live = await t.query(api.corners.live, { slug: CHI });
  const removed = await t.mutation(api.accounts.removeMine, {
    accountId: saved.accountId,
    keyHash: KEY,
  });
  await t.run(async (ctx) => await ctx.db.delete("rooms", roomId));
  const currentUnknown = await current();
  return {
    list,
    pileChicago,
    pileGeorgia,
    pileUnknown,
    live,
    liveUnknown,
    mint,
    mintRefused,
    opened,
    pushed,
    stopped,
    currentEmpty,
    currentUnknown,
    currentWords,
    currentLanded,
    reading,
    readingRefused,
    refusedPickALeg,
    refusedReadingChanged,
    saved,
    matches,
    matchesUnknown,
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
 * What a shipped app can decode, from Android versionCode 1 and 2 (Models.kt, Rooms.kt and
 * Speech.kt at 5bb16fd) and iOS up to build 4 (Models.swift, Room.swift, ConvexStore.swift and
 * Voice.swift), the stricter of the two for each key. "key" must be sent; "key?" may be left out,
 * but is never null, which Android refuses for a list; "key|null" must be sent and may be null.
 * "int" is a whole number, which Swift's Int needs. null is a reply that is null. Never loosen a
 * line here while a build that needs it can still be installed.
 */
type Shape = string | null | Shape[] | { [key: string]: Shape };
const SUMMARY = {
  slug: "string",
  title: "string",
  city: "string",
  sourceKind: "string",
  judgeDoor: "boolean",
  windowStart: "string",
  windowEnd: "string",
};
const PILE = {
  corner: {
    ...SUMMARY,
    _id: "string",
    _creationTime: "number",
    radiusM: "number",
    legs: [{ legId: "string", name: "string", bearingDeg: "number" }],
    "eraNotes?": "string",
    snapshotSha256: "string",
    "retrievedAt?": "string",
    attribution: ["string"],
  },
  records: [
    {
      _id: "string",
      date: "string",
      x: "number",
      y: "number",
      "collisionType|null": "string",
      "vehicles?": [{ "leg|null": "string", maneuver: "string", "onRed?": "boolean" }],
      "movementKey?": "string",
      "pedBike?": "boolean",
    },
  ],
  rowsHidden: "boolean",
};
const MINT = {
  ok: "boolean",
  "token?": "string",
  "model?": "string",
  "reason?": "string",
  "expiresInSeconds?": "int",
  "maxSessionSeconds?": "int",
  "retryAfterMs?": "int",
};
const LANDED = {
  accountId: "string",
  matchCount: "int",
  stamp: "string",
  basis: "string",
  held: "boolean",
};
const CURRENT = {
  _id: "string",
  cornerSlug: "string",
  kind: "string",
  expiresAt: "number",
  expired: "boolean",
  "live|null": {
    words: "string",
    "fromLeg?": "string",
    "movement?": "string",
    progress: "number",
    engine: "string",
    updatedAt: "number",
    "clearGen?": "int",
    "landed?": LANDED,
    "ended?": "string",
  },
};
const READING = {
  kind: "string",
  "movement?": "string",
  "choices?": [{ fromLeg: "string", line: "string" }],
  "code?": "string",
};
const REFUSAL = { code: "string", "options?": ["string"] };
const SHIPPED: Record<keyof Replies, Shape> = {
  list: [SUMMARY],
  pileChicago: PILE,
  pileGeorgia: PILE,
  pileUnknown: null,
  live: { recordsTotal: "int", neighboursPublic: "int", byMovement: "ints" },
  liveUnknown: null,
  mint: MINT,
  mintRefused: MINT,
  opened: { roomId: "string", expiresAt: "number" },
  pushed: { written: "boolean" },
  stopped: null,
  currentEmpty: CURRENT,
  currentUnknown: null,
  currentWords: CURRENT,
  currentLanded: CURRENT,
  reading: READING,
  readingRefused: READING,
  refusedPickALeg: REFUSAL,
  refusedReadingChanged: REFUSAL,
  saved: { ...LANDED, fromLeg: "string", movement: "string" },
  matches: [
    {
      accountId: "string",
      seat: "string",
      "otherParty?": "string",
      monthBucket: "string",
      engine: "string",
    },
  ],
  matchesUnknown: null,
  removed: { removed: "boolean" },
};

/** Where a reply is not what the shape allows. An empty list is one too: it would check nothing. */
function problems(value: unknown, shape: Shape, at: string): string[] {
  const not = (what: string) => [`${at} is not ${what}: ${JSON.stringify(value)}`];
  if (shape === null) return value === null ? [] : not("null");
  if (shape === "int") return Number.isInteger(value) ? [] : not("a whole number");
  if (Array.isArray(shape)) {
    if (!Array.isArray(value) || value.length === 0) return not("a list with something in it");
    return value.flatMap((v, i) => problems(v, shape[0], `${at}[${i}]`));
  }
  if (typeof shape === "string" && shape !== "ints") {
    return typeof value === shape ? [] : not(`a ${shape}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return not("an object");
  const sent = value as Record<string, unknown>;
  if (shape === "ints") {
    return Object.entries(sent).flatMap(([k, v]) => problems(v, "int", `${at}.${k}`));
  }
  return Object.entries(shape as Record<string, Shape>).flatMap(([name, inner]) => {
    const [key] = name.split(/[?|]/);
    if (!Object.hasOwn(sent, key)) return name.endsWith("?") ? [] : [`${at}.${key} is missing`];
    if (sent[key] === null && name.endsWith("|null")) return [];
    return problems(sent[key], inner, `${at}.${key}`);
  });
}

it("every reply is one the shipped apps can decode", async () => {
  // Read back from text, as an app gets it: a key set to undefined is not sent.
  const sent = JSON.parse(JSON.stringify(await replies())) as Record<string, unknown>;
  expect(Object.keys(sent).sort()).toEqual(Object.keys(SHIPPED).sort());
  expect(Object.entries(SHIPPED).flatMap(([k, shape]) => problems(sent[k], shape, k))).toEqual([]);
  // What the apps need beyond the types, or Talk and a save with two approaches do nothing.
  expect(sent.mint).toMatchObject({ ok: true, token: expect.stringMatching(/./) });
  expect(sent.mintRefused).toMatchObject({ ok: false, retryAfterMs: expect.any(Number) });
  expect(sent.refusedPickALeg).toEqual({
    code: "PICK_A_LEG",
    options: ["roosevelt-e", "roosevelt-w"],
  });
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

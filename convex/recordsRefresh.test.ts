// The daily crash-record refresh (convex/recordsRefresh.ts) end to end, on the two real corners
// seeded from the committed files by the seed's own loader. A fake fetch serves the committed
// raw pull, plus new crash rows made for these tests only (copies of real rows under new keys,
// dated after the bake), and records every Sentry check-in.
//
// Each test seeds the first BAKED records of a corner, not all of them: convex-test answers an
// index lookup by walking the whole table, so seeding 1,058 records and looking each one up cost
// 0.5 to 1.5 s a test here and passed the 5 s limit on CI. One test a city runs the full bake.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import crons from "./crons";
import schema from "./schema";
import { modules } from "./test.setup";
import { loadCorner, batches, parseSeedArgs, seedCorner } from "../scripts/seed-core.mjs";
import { isLocalDeployment, MAX_PAGES, REASONS, RECORDS_REFRESH_MONITOR } from "./recordsRefresh";
import { cornerTally, scanShown, tallyOf } from "./tallies";
import { refreshedSlug } from "./seed";
import { keyListSha256, keyListText, SOURCES } from "../data/record-checks.mjs";
import { countAsOf } from "../src/components/freshness";

type Row = Record<string, unknown>;
type Slug = "chi-halsted-roosevelt" | "nyc-atlantic-flatbush";
const SLUGS: Slug[] = ["chi-halsted-roosevelt", "nyc-atlantic-flatbush"];
const KEY: Record<Slug, string> = {
  "chi-halsted-roosevelt": "crash_record_id",
  "nyc-atlantic-flatbush": "collision_id",
};
const VEH_ID: Record<Slug, string> = {
  "chi-halsted-roosevelt": "crash_unit_id",
  "nyc-atlantic-flatbush": "unique_id",
};
const HOST: Record<string, Slug> = {
  "data.cityofchicago.org": "chi-halsted-roosevelt",
  "data.cityofnewyork.us": "nyc-atlantic-flatbush",
};
const DSN = "https://abc123publickey@o4500.ingest.us.sentry.io/4511";
/** A run time for the mutations called directly (a fixture, not a clock reading). */
const RUN_AT = "2026-12-18T10:37:00Z";

const raw = (slug: Slug, file: string) =>
  JSON.parse(readFileSync(`data/raw/${slug}/${file}.json`, "utf8")) as Row[];

/** How many of a corner's baked records a test seeds, unless it asks for the full bake. */
const BAKED = 40;

/**
 * A corner as the seed's own loader reads it, cut to its first BAKED records with the key list
 * bound to those, unless `full`. A cut corner keeps the bake's snapshot id and window.
 */
function bake(slug: Slug, full = false) {
  const c = loadCorner(slug, { dataDir: "data", privateDir: undefined });
  if (full) return c;
  const records = c.records.slice(0, BAKED) as { sourceKey: string }[];
  const keysSha256 = createHash("sha256")
    .update(keyListText(records.map((r) => r.sourceKey)))
    .digest("hex");
  return { ...c, records, cornerArgs: { ...c.cornerArgs, rowCount: records.length, keysSha256 } };
}

/**
 * The committed raw crash pull for what `bake` seeds: every raw crash the bake left out (too far,
 * no place), and those of the seeded records. The rows of records cut by `bake` are cut too, or
 * the refresh would read them as new.
 */
function pulledCrashes(slug: Slug, full: boolean) {
  const keysOf = (records: { sourceKey: string }[]) => new Set(records.map((r) => r.sourceKey));
  const onFile = keysOf(bake(slug, true).records);
  const kept = keysOf(bake(slug, full).records);
  return raw(slug, "crashes").filter((r) => {
    const key = r[KEY[slug]] as string;
    return kept.has(key) || !onFile.has(key);
  });
}

/**
 * `count` new crash rows for a corner: copies of the first raw crash that is on file, under new
 * keys, dated on `day` (2026-12-17 unless a late report's older day), with copies of its
 * vehicle rows.
 */
function newRows(slug: Slug, count: number, day = "2026-12-17") {
  const crashes = raw(slug, "crashes");
  const vehicles = raw(slug, "vehicles");
  const records = JSON.parse(readFileSync(`data/snapshots/${slug}/records.json`, "utf8")) as {
    sourceKey: string;
  }[];
  const onFile = new Set(records.map((r) => r.sourceKey));
  const source = crashes.find((r) => onFile.has(r[KEY[slug]] as string));
  if (source === undefined) throw new Error(`no raw crash of ${slug} is on file`);
  const units = vehicles.filter((u) => u[KEY[slug]] === source[KEY[slug]]);
  const out = { crashes: [] as Row[], vehicles: [] as Row[] };
  for (let i = 0; i < count; i++) {
    const key = slug === "chi-halsted-roosevelt" ? `f${"0".repeat(126)}${i}` : `999000${i}`;
    out.crashes.push({
      ...source,
      [KEY[slug]]: key,
      crash_date:
        slug === "chi-halsted-roosevelt" ? `${day}T0${i}:15:00.000` : `${day}T00:00:00.000`,
      ...(slug === "nyc-atlantic-flatbush" ? { crash_time: `${i}:15` } : {}),
    });
    units.forEach((u, j) =>
      out.vehicles.push({ ...u, [KEY[slug]]: key, [VEH_ID[slug]]: `test-${i}-${j}` }),
    );
  }
  return out;
}

type Call = { url: URL; body: unknown };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Each run's closing check-in status, after checking that the run sent Sentry exactly two
 * check-ins, in_progress and that one, under one id of its own. Read from the body alone: Sentry
 * ignores the query of a JSON request (sentryCron.test.ts).
 */
function runsSent(calls: Call[]): string[] {
  const bodies = calls
    .filter((c) => c.url.host.endsWith("sentry.io"))
    .map((c) => c.body as { check_in_id?: string; status: string });
  expect(bodies.length % 2).toBe(0);
  const ids = new Set<string>();
  const closed: string[] = [];
  for (let i = 0; i < bodies.length; i += 2) {
    const [opening, closing] = [bodies[i], bodies[i + 1]];
    expect(opening.status).toBe("in_progress");
    expect(opening.check_in_id).toMatch(UUID);
    expect(closing.check_in_id).toBe(opening.check_in_id);
    ids.add(opening.check_in_id!);
    closed.push(closing.status);
  }
  expect(ids.size, "one id a run").toBe(closed.length);
  return closed;
}

/**
 * A fake fetch: each city's crash and vehicle tables, and Sentry. `fail` answers for a city;
 * `full` names the city seeded with its full bake.
 */
function fakeFetch(
  extra: Partial<Record<Slug, { crashes: Row[]; vehicles: Row[] }>>,
  fail: Partial<Record<Slug, () => Response>> = {},
  full?: Slug,
) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    if (url.host.endsWith("sentry.io")) return new Response(null, { status: 202 });
    const slug = HOST[url.host];
    if (slug === undefined) throw new Error(`unexpected fetch to ${url.host}`);
    const failure = fail[slug];
    if (failure) return failure();
    if (Number(url.searchParams.get("$offset")) > 0) return Response.json([]);
    const more = extra[slug] ?? { crashes: [], vehicles: [] };
    if (url.pathname.endsWith("85ca-t3if.json") || url.pathname.endsWith("h9gi-nx95.json")) {
      return Response.json([...pulledCrashes(slug, slug === full), ...more.crashes]);
    }
    const where = url.searchParams.get("$where") ?? "";
    const keys = new Set([...where.matchAll(/'([^']*)'/g)].map((m) => m[1]));
    const rows = [...raw(slug, "vehicles"), ...more.vehicles];
    return Response.json(rows.filter((r) => keys.has(r[KEY[slug]] as string)));
  });
  vi.stubGlobal("fetch", fn);
  return { calls, cityCalls: () => calls.filter((c) => !c.url.host.endsWith("sentry.io")) };
}

const makeTest = () => {
  const t = convexTest(schema, modules);
  registerRateLimiter(t);
  return t;
};
type Test = ReturnType<typeof makeTest>;

async function seed(t: Test, slug: Slug, extra: Record<string, unknown> = {}, full = false) {
  const c = bake(slug, full);
  await t.mutation(internal.seed.upsertCorner, { ...c.cornerArgs, ...extra });
  for (const batch of batches(c.records)) {
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: c.manifest.sha256,
      fileSha256: c.manifest.sha256,
      records: batch,
    });
  }
  return await t.mutation(internal.seed.finishRecords, {
    slug,
    snapshotSha256: c.manifest.sha256,
    sourceKeys: c.records.map((r: { sourceKey: string }) => r.sourceKey),
    ...extra,
  });
}

async function seeded(full?: Slug) {
  const t = makeTest();
  for (const slug of SLUGS) await seed(t, slug, {}, slug === full);
  return t;
}

const corner = (t: Test, slug: Slug) =>
  t.run(async (ctx) =>
    ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique(),
  );

/** The stored tally is read (not recounted) and equals a recount of the shown records. */
async function expectTallyCurrent(t: Test, slug: Slug) {
  await t.run(async (ctx) => {
    const c = await ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (c === null) throw new Error("no corner");
    const stored = await cornerTally(ctx, c, { points: true });
    const counted = tallyOf(c, await scanShown(ctx, c));
    expect(stored.stored).toBe(true);
    expect(stored.recordsTotal).toBe(counted.recordsTotal);
    expect(stored.byMovement).toEqual(counted.byMovement);
    if (c.judgeDoor) expect(stored.points).toEqual(counted.points);
  });
}

beforeEach(() => {
  vi.stubEnv("SENTRY_DSN", DSN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the daily refresh", () => {
  it.each<[Slug, number]>([
    ["chi-halsted-roosevelt", 384],
    ["nyc-atlantic-flatbush", 674],
  ])("finds every record of the full %s bake on file, and adds none", async (slug, rows) => {
    const t = await seeded(slug);
    const fake = fakeFetch({}, {}, slug);
    const run = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(run.find((r) => r.slug === slug)).toMatchObject({
      ok: true,
      looked: rows,
      inserted: 0,
      waiting: 0,
      requests: 1,
    });
    // The whole committed pull was served: no row was cut for this city.
    expect(pulledCrashes(slug, true)).toEqual(raw(slug, "crashes"));
    expect(fake.cityCalls()).toHaveLength(2);
    await expectTallyCurrent(t, slug);
  });

  it("inserts each new record once, and keeps the stored tally current", async () => {
    const t = await seeded();
    const fake = fakeFetch({
      "chi-halsted-roosevelt": newRows("chi-halsted-roosevelt", 2),
      "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 3),
    });
    const before = await corner(t, "chi-halsted-roosevelt");

    const first = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(first.map((r) => [r.slug, r.ok, r.inserted])).toEqual([
      ["chi-halsted-roosevelt", true, 2],
      ["nyc-atlantic-flatbush", true, 3],
    ]);
    // One crash request a city, plus one vehicle request for the new keys.
    expect(first.map((r) => r.requests)).toEqual([2, 2]);
    // Every lookup and write is counted by Convex's own counters.
    for (const r of first) expect(r.usage.documentsRead).toBeGreaterThan(0);

    const chi = await corner(t, "chi-halsted-roosevelt");
    expect(chi?.refresh?.added).toBe(2);
    expect(chi?.refresh?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(chi?.refresh?.failure).toBeUndefined();
    expect(chi?.windowEnd).toBe("2026-12-17");
    // The bake's fingerprint stays the bake's.
    expect(chi?.snapshotSha256).toBe(before?.snapshotSha256);
    expect(chi?.rowCount).toBe(before?.rowCount);
    expect(chi?.keysSha256).toBe(before?.keysSha256);
    const added = await t.run(async (ctx) =>
      (await ctx.db.query("records").collect()).filter((r) => r.addedAt !== undefined),
    );
    expect(added).toHaveLength(5);
    expect(added.every((r) => !r.removed && r.addedAt === chi?.refresh?.checkedAt)).toBe(true);
    for (const slug of SLUGS) await expectTallyCurrent(t, slug);

    // The second run finds nothing new and writes no record.
    const second = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(second.map((r) => r.inserted)).toEqual([0, 0]);
    expect(second.map((r) => r.requests)).toEqual([1, 1]);
    expect((await corner(t, "chi-halsted-roosevelt"))?.refresh?.added).toBe(2);
    for (const slug of SLUGS) await expectTallyCurrent(t, slug);

    // Sentry: in_progress with the monitor's crontab, then ok, once a run.
    const sentry = fake.calls.filter((c) => c.url.host.endsWith("sentry.io"));
    expect(runsSent(fake.calls)).toEqual(["ok", "ok"]);
    expect(sentry.every((c) => c.url.pathname.includes(`/cron/${RECORDS_REFRESH_MONITOR}/`))).toBe(
      true,
    );
    expect(sentry[0].body).toEqual({
      check_in_id: expect.stringMatching(UUID),
      status: "in_progress",
      monitor_config: {
        schedule: { type: "crontab", value: "37 10 * * *" },
        checkin_margin: 30,
        max_runtime: 15,
        timezone: "UTC",
      },
    });
    // Only the two cities' sites: never Georgia's source.
    expect(fake.cityCalls().every((c) => c.url.host in HOST)).toBe(true);
  });

  it("records a throttled city with its reason, and still refreshes the other", async () => {
    const t = await seeded();
    const fake = fakeFetch(
      { "chi-halsted-roosevelt": newRows("chi-halsted-roosevelt", 1) },
      { "nyc-atlantic-flatbush": () => new Response("Too Many Requests", { status: 429 }) },
    );
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(
      /nyc-atlantic-flatbush failed/,
    );
    const nyc = await corner(t, "nyc-atlantic-flatbush");
    expect(nyc?.refresh?.failure?.reason).toBe(REASONS.throttled);
    expect(nyc?.refresh?.checkedAt).toBeUndefined();
    expect((await corner(t, "chi-halsted-roosevelt"))?.refresh?.added).toBe(1);
    // A 429 is not retried, and no faster pace or token is tried.
    expect(fake.cityCalls().filter((c) => c.url.host === "data.cityofnewyork.us")).toHaveLength(1);
    expect(runsSent(fake.calls)).toEqual(["error"]);
  });

  it.each<[string, () => Response, string | undefined, number]>([
    ["a 5xx, after one retry", () => new Response("oops", { status: 503 }), REASONS.down, 2],
    [
      "a 400 about a column",
      () => new Response("query.soql.no-such-column: no such column: crash_date", { status: 400 }),
      REASONS.columns,
      1,
    ],
    [
      "a 403 that says nothing more",
      () => new Response("forbidden", { status: 403 }),
      undefined,
      1,
    ],
    [
      "a 403 that says rate limit",
      () => new Response("rate limit exceeded", { status: 403 }),
      REASONS.throttled,
      1,
    ],
  ])(
    "gives a reason only when the response says what went wrong: %s",
    async (_, answer, reason, requests) => {
      const t = await seeded();
      const fake = fakeFetch({}, { "chi-halsted-roosevelt": answer });
      await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow();
      const chi = await corner(t, "chi-halsted-roosevelt");
      expect(chi?.refresh?.failure?.reason).toBe(reason);
      expect(fake.cityCalls().filter((c) => c.url.host === "data.cityofchicago.org")).toHaveLength(
        requests,
      );
    },
  );

  it("clears a failure on the next good run", async () => {
    const t = await seeded();
    fakeFetch({}, { "chi-halsted-roosevelt": () => new Response("x", { status: 429 }) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow();
    vi.unstubAllGlobals();
    fakeFetch({});
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    const chi = await corner(t, "chi-halsted-roosevelt");
    expect(chi?.refresh?.failure).toBeUndefined();
    expect(chi?.refresh?.checkedAt).toBeDefined();
  });
});

it("checks only Chicago and New York, so every unchecked corner is Georgia's", () => {
  // The Proof page names Georgia DOT for every corner the refresh does not check
  // (src/components/freshness.ts), so a new hand-updated source must change that label first.
  const slugs = Object.keys(SOURCES) as (keyof typeof SOURCES)[];
  expect(slugs.filter(refreshedSlug).sort()).toEqual(SLUGS.slice().sort());
  for (const slug of slugs.filter((s) => !refreshedSlug(s))) expect(SOURCES[slug]).toBe("gdot");
  expect(refreshedSlug("no-such-corner")).toBe(false);
});

describe("seed:refreshRecords refuses", () => {
  const row = {
    sourceKey: "999123",
    date: "2026-12-17T05:00:00Z",
    x: 1,
    y: 2,
    collisionType: null,
    vehicles: [],
    pedBike: false,
  };
  const sha = (slug: Slug) =>
    (
      JSON.parse(readFileSync(`data/snapshots/${slug}/manifest.json`, "utf8")) as {
        sha256: string;
      }
    ).sha256;

  it("a key already on file", async () => {
    const t = await seeded();
    const onFile = bake("nyc-atlantic-flatbush").records[0];
    await expect(
      t.mutation(internal.seed.refreshRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: sha("nyc-atlantic-flatbush"),
        at: RUN_AT,
        records: [onFile],
      }),
    ).rejects.toThrow(/already on file/);
  });

  it("a snapshot the corner is no longer on", async () => {
    const t = await seeded();
    await expect(
      t.mutation(internal.seed.refreshRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: "0".repeat(64),
        at: RUN_AT,
        records: [row],
      }),
    ).rejects.toThrow(/moved to snapshot/);
  });

  it("a corner being seeded", async () => {
    const t = await seeded();
    const c = bake("nyc-atlantic-flatbush");
    // Stage another snapshot: the corner now waits for its finishRecords.
    await t.mutation(internal.seed.upsertCorner, { ...c.cornerArgs, windowEnd: "2026-12-05" });
    await expect(
      t.mutation(internal.seed.refreshRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: sha("nyc-atlantic-flatbush"),
        at: RUN_AT,
        records: [row],
      }),
    ).rejects.toThrow(/being seeded/);
  });

  it("a Georgia corner, which it never reads or writes", async () => {
    const t = makeTest();
    await expect(
      t.mutation(internal.seed.refreshRecords, {
        slug: "ga-chastain-frey",
        snapshotSha256: "0".repeat(64),
        at: RUN_AT,
        records: [],
      }),
    ).rejects.toThrow(/never reads or writes/);
  });
});

describe("a re-seed after the refresh added records", () => {
  async function refreshed() {
    const t = await seeded();
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 2) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    expect((await corner(t, "nyc-atlantic-flatbush"))?.refresh?.added).toBe(2);
    return t;
  }

  it("is refused before any write without discardRefresh", async () => {
    const t = await refreshed();
    const before = await corner(t, "nyc-atlantic-flatbush");
    await expect(seed(t, "nyc-atlantic-flatbush")).rejects.toThrow(
      /holds 2 record\(s\) the daily refresh added/,
    );
    expect(await corner(t, "nyc-atlantic-flatbush")).toEqual(before);
  });

  it("is refused at finishRecords too, if the refresh added records after upsertCorner", async () => {
    const t = await seeded();
    const c = bake("nyc-atlantic-flatbush");
    await t.mutation(internal.seed.upsertCorner, c.cornerArgs);
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 1) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: c.manifest.sha256,
        sourceKeys: c.records.map((r: { sourceKey: string }) => r.sourceKey),
      }),
    ).rejects.toThrow(/holds 1 record\(s\)/);
  });

  it("with discardRefresh zeroes refresh on a corner that stays on its snapshot", async () => {
    // A late report: its crash date is older than the bake's window end, so windowEnd stays,
    // the re-seed stages nothing, and finishRecords settles the same snapshot.
    const t = await seeded();
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 2, "2021-06-01") });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    const windowEnd = bake("nyc-atlantic-flatbush").cornerArgs.windowEnd;
    expect((await corner(t, "nyc-atlantic-flatbush"))?.windowEnd).toBe(windowEnd);
    const finish = await seed(t, "nyc-atlantic-flatbush", { discardRefresh: true });
    expect(finish.removed).toBe(2);
    expect((await corner(t, "nyc-atlantic-flatbush"))?.refresh).toEqual({
      added: 0,
      changedAt: expect.any(String),
    });
    await expectTallyCurrent(t, "nyc-atlantic-flatbush");
  });

  it("dates nothing on a first seed, even one that replaced another before it finished", async () => {
    const t = makeTest();
    const first = { ...bake("nyc-atlantic-flatbush").cornerArgs, snapshotSha256: "e".repeat(64) };
    await t.mutation(internal.seed.upsertCorner, first);
    await seed(t, "nyc-atlantic-flatbush");
    // Its count is the bake's, as of the bake.
    expect((await corner(t, "nyc-atlantic-flatbush"))?.refresh).toBeUndefined();
    expect((await corner(t, "nyc-atlantic-flatbush"))?.staging).toBeUndefined();
  });

  it("with nothing added, leaves the corner unchanged and keeps checkedAt", async () => {
    const t = await seeded();
    fakeFetch({});
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    const before = await corner(t, "nyc-atlantic-flatbush");
    expect(before?.refresh).toEqual({ added: 0, checkedAt: expect.any(String) });
    const c = bake("nyc-atlantic-flatbush");
    const up = await t.mutation(internal.seed.upsertCorner, c.cornerArgs);
    expect(up.change).toBe("unchanged");
    await seed(t, "nyc-atlantic-flatbush");
    expect(await corner(t, "nyc-atlantic-flatbush")).toEqual(before);
  });

  it("with discardRefresh drops the added records, and the next run adds them back", async () => {
    const t = await refreshed();
    const finish = await seed(t, "nyc-atlantic-flatbush", { discardRefresh: true });
    expect(finish.removed).toBe(2);
    const nyc = await corner(t, "nyc-atlantic-flatbush");
    expect(nyc?.refresh).toEqual({ added: 0, changedAt: expect.any(String) });
    expect(nyc?.windowEnd).toBe(bake("nyc-atlantic-flatbush").cornerArgs.windowEnd);
    await expectTallyCurrent(t, "nyc-atlantic-flatbush");
    // Deleted, not hidden: a hidden record would be on file for good and never shown again.
    const added = await t.run(async (ctx) =>
      (await ctx.db.query("records").collect()).filter((r) => r.addedAt !== undefined),
    );
    expect(added).toHaveLength(0);
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 2) });
    const next = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(next.find((r) => r.slug === "nyc-atlantic-flatbush")).toMatchObject({
      ok: true,
      inserted: 2,
    });
    expect((await corner(t, "nyc-atlantic-flatbush"))?.refresh?.added).toBe(2);
    await expectTallyCurrent(t, "nyc-atlantic-flatbush");
  });
});

describe("the seed scripts' --discard-refresh", () => {
  /** The calls seedCorner makes, answered as a finished seed would answer them. */
  function calls(argv: string[]) {
    const opts = parseSeedArgs(["--dry-run", ...argv]);
    const c = loadCorner("nyc-atlantic-flatbush", opts);
    const made: [string, Record<string, unknown>][] = [];
    const run = (name: string, args: Record<string, unknown>) => {
      made.push([name, args]);
      if (name === "seed:upsertCorner") return { change: "unchanged" };
      if (name === "seed:upsertRecords") return { inserted: 0, updated: 0, unchanged: 0 };
      return { active: c.manifest.row_count, corner: "unchanged", revealed: 0, removed: 0 };
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    seedCorner(run, c, opts);
    log.mockRestore();
    return made.filter(([name]) => name !== "seed:upsertRecords");
  }

  it("is sent to upsertCorner and finishRecords only when given", () => {
    expect(parseSeedArgs(["--dry-run"]).discardRefresh).toBe(false);
    const plain = calls([]);
    expect(plain.map(([name]) => name)).toEqual(["seed:upsertCorner", "seed:finishRecords"]);
    expect(plain.every(([, args]) => !("discardRefresh" in args))).toBe(true);
    const discard = calls(["--discard-refresh"]);
    expect(discard.map(([, args]) => args.discardRefresh)).toEqual([true, true]);
  });
});

describe("the refresh's edges", () => {
  const CHI: Slug = "chi-halsted-roosevelt";
  const NYC: Slug = "nyc-atlantic-flatbush";
  const records = (t: Test) => t.run(async (ctx) => await ctx.db.query("records").collect());

  it("waits for a new crash's vehicle rows, then inserts it with them", async () => {
    const t = await seeded();
    const rows = newRows(CHI, 1);
    fakeFetch({ [CHI]: { crashes: rows.crashes, vehicles: [] } });
    const first = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(first.find((r) => r.slug === CHI)).toMatchObject({ ok: true, inserted: 0, waiting: 1 });
    vi.unstubAllGlobals();
    fakeFetch({ [CHI]: rows });
    const second = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(second.find((r) => r.slug === CHI)).toMatchObject({ inserted: 1, waiting: 0 });
    const added = (await records(t)).filter((r) => r.addedAt !== undefined);
    expect(added).toHaveLength(1);
    expect(added[0].vehicles.length).toBeGreaterThan(0);
    await expectTallyCurrent(t, CHI);
  });

  it("waits while only a new crash's pedestrian row is filed, then inserts it with its driver", async () => {
    const t = await seeded();
    const rows = newRows(CHI, 1);
    const walker = { ...rows.vehicles[0], [VEH_ID[CHI]]: "test-walker", unit_type: "PEDESTRIAN" };
    fakeFetch({ [CHI]: { crashes: rows.crashes, vehicles: [walker] } });
    const first = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(first.find((r) => r.slug === CHI)).toMatchObject({ ok: true, inserted: 0, waiting: 1 });
    vi.unstubAllGlobals();
    fakeFetch({ [CHI]: { crashes: rows.crashes, vehicles: [walker, ...rows.vehicles] } });
    const second = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(second.find((r) => r.slug === CHI)).toMatchObject({ inserted: 1, waiting: 0 });
    const added = (await records(t)).filter((r) => r.addedAt !== undefined);
    expect(added).toHaveLength(1);
    expect(added[0].movementKey).toBeDefined();
    await expectTallyCurrent(t, CHI);
  });

  it("sends the check's date, the insert's and a failure's reason to every reader", async () => {
    const t = await seeded();
    fakeFetch({ [NYC]: newRows(NYC, 2) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    const good = (await corner(t, NYC))!.refresh!;
    const baked = (await corner(t, NYC))!.retrievedAt!;
    expect(Date.parse(good.checkedAt!)).toBeGreaterThan(Date.parse(baked));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakeFetch({}, { [NYC]: () => new Response("", { status: 429 }) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(NYC);

    const shown = (await t.query(api.proof.summary, {})).corners.find((c) => c.slug === NYC)!;
    expect(shown).toMatchObject({
      recordsTotal: BAKED + 2,
      checkedAt: good.checkedAt,
      changedAt: good.changedAt,
      failureReason: REASONS.throttled,
    });
    const asOf = countAsOf(good);
    expect(await (await t.fetch(`/corners/${NYC}/counts`)).json()).toMatchObject({
      records: BAKED + 2,
      as_of: asOf,
    });
    const pile = await t.query(api.corners.pile, { slug: NYC });
    expect(countAsOf(pile!.corner.refresh!)).toBe(asOf);
  });

  it("runs once a day, and passes no limits of its own", () => {
    expect(crons.crons["records refresh"]).toMatchObject({
      name: "recordsRefresh:run",
      args: [{}],
      schedule: { type: "daily" },
    });
  });

  it.each([
    ["never answers", () => new Promise<Response>(() => undefined)],
    ["stops halfway through its answer", () => new Response(new ReadableStream({}))],
  ])("fails a city that %s, and still refreshes the next", async (_, answer) => {
    const t = await seeded();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { calls } = fakeFetch({ [NYC]: newRows(NYC, 1) });
    const answered = fetch;
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      if (!String(input).includes("cityofchicago")) return await answered(input, init);
      // As a real fetch does, it ends only when its signal aborts.
      const signal = init!.signal!;
      const ended = new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason as Error)),
      );
      const response = await Promise.race([Promise.resolve(answer()), ended]);
      vi.spyOn(response, "text").mockReturnValue(ended);
      return response;
    });
    await expect(
      t.action(internal.recordsRefresh.run, { paceMs: 0, timeoutMs: 40 }),
    ).rejects.toThrow(`recordsRefresh: ${CHI} failed`);
    expect(error.mock.calls.flat().join(" ")).toContain("did not answer within 40 ms");
    expect((await corner(t, CHI))?.refresh).toEqual({
      added: 0,
      failure: { at: expect.any(String), reason: REASONS.down },
    });
    expect((await corner(t, NYC))?.refresh).toMatchObject({
      added: 1,
      checkedAt: expect.any(String),
    });
    expect(runsSent(calls)).toEqual(["error"]);
  });

  it("fails a pull that lists under half of the records on file, and keeps the last check", async () => {
    const t = await seeded();
    fakeFetch({});
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    const good = (await corner(t, CHI))!.refresh!.checkedAt;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const few = new Set(
      bake(CHI)
        .records.slice(0, 19)
        .map((r: { sourceKey: string }) => r.sourceKey),
    );
    const part = raw(CHI, "crashes").filter((r) => few.has(r[KEY[CHI]] as string));
    fakeFetch({}, { [CHI]: () => Response.json(part) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(CHI);
    expect(error.mock.calls.flat().join(" ")).toContain("lists 19 of the 40 records on file");
    expect((await corner(t, CHI))?.refresh).toEqual({
      added: 0,
      checkedAt: good,
      failure: { at: expect.any(String) },
    });
  });

  it("reports an error, and marks nothing, when a corner moves to a new bake before its check", async () => {
    const t = await seeded();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A new crash with no vehicle yet: nothing is inserted, so saving the check is the next write.
    fakeFetch({ [CHI]: { ...newRows(CHI, 1), vehicles: [] } });
    const answered = fetch;
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      if (String(input).includes("68nd-jvt3")) {
        await t.run(async (ctx) => {
          const c = (await ctx.db.query("corners").collect()).find((row) => row.slug === CHI)!;
          await ctx.db.patch("corners", c._id, { snapshotSha256: "e".repeat(64) });
        });
      }
      return await answered(input, init);
    });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(CHI);
    expect(error.mock.calls.flat().join(" ")).toContain("before its check was saved");
    expect((await corner(t, CHI))?.snapshotSha256).toBe("e".repeat(64));
    expect((await corner(t, CHI))?.refresh).toBeUndefined();
  });

  it("fails the check when the source lists a record that is on file but hidden", async () => {
    const t = await seeded();
    const { sourceKey } = bake(CHI).records[0];
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("records").collect()).find((r) => r.sourceKey === sourceKey);
      await ctx.db.patch("records", row!._id, { removed: true });
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakeFetch({ [CHI]: newRows(CHI, 1) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(CHI);
    expect(error.mock.calls.flat().join(" ")).toContain(
      "1 record(s) the source lists are hidden on file",
    );
    // What is new still goes in; only the check is not a good one.
    const refresh = (await corner(t, CHI))?.refresh;
    expect(refresh).toMatchObject({ added: 1, failure: { at: expect.any(String) } });
    expect(refresh?.checkedAt).toBeUndefined();
  });

  it("dates a count by a later discard, and the total by the corner checked longest ago", async () => {
    const t = await seeded();
    fakeFetch({ [CHI]: newRows(CHI, 1), [NYC]: newRows(NYC, 1) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    const checkedAt = (await corner(t, NYC))!.refresh!.checkedAt!;
    const later = Date.parse(checkedAt) + 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ now: later, toFake: ["Date"] });
    // The seed stopped before New York.
    await seed(t, CHI, { discardRefresh: true });
    vi.useRealTimers();
    const refresh = (await corner(t, CHI))?.refresh;
    expect(refresh).toEqual({ added: 0, changedAt: expect.any(String) });
    expect(Date.parse(refresh!.changedAt!)).toBeGreaterThanOrEqual(later);
    const { corners } = await t.query(api.proof.summary, {});
    expect(countAsOf(corners.find((c) => c.slug === CHI)!)).toBe(refresh!.changedAt);
    expect((await (await t.fetch("/stats")).json()).as_of).toBe(checkedAt);
  });

  it("dates a count by its insert, in the insert's own transaction", async () => {
    const t = await seeded();
    const built = newRows(NYC, 1);
    fakeFetch({ [NYC]: built });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    const nyc = await corner(t, NYC);
    // A good run writes both, at the same time.
    expect(nyc?.refresh?.changedAt).toBe(nyc?.refresh?.checkedAt);
    // refreshRecords alone (a run that stopped before refreshChecked) still dates the count.
    const t2 = await seeded();
    const row = { ...bake(NYC).records[0], sourceKey: "999777" };
    await t2.mutation(internal.seed.refreshRecords, {
      slug: NYC,
      snapshotSha256: (await corner(t2, NYC))!.snapshotSha256,
      at: RUN_AT,
      records: [row],
    });
    expect((await corner(t2, NYC))?.refresh).toEqual({ added: 1, changedAt: RUN_AT });
    // A later good check keeps it.
    await t2.mutation(internal.seed.refreshChecked, { slug: NYC, at: RUN_AT, ok: true });
    expect((await corner(t2, NYC))?.refresh).toEqual({
      added: 1,
      changedAt: RUN_AT,
      checkedAt: RUN_AT,
    });
  });

  it("fails, and keeps the last good check, when the pull holds no usable crash within 40 m", async () => {
    const t = await seeded();
    const far = raw(CHI, "crashes").map((r) => ({ ...r, latitude: "41.0", longitude: "-87.0" }));
    fakeFetch({}, { [CHI]: () => Response.json(far) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow(
      /chi-halsted-roosevelt failed/,
    );
    const chi = await corner(t, CHI);
    expect(chi?.refresh?.checkedAt).toBeUndefined();
    expect(chi?.refresh?.failure).toEqual({ at: expect.any(String) });
  });

  it("stops a pull whose site repeats a page, or never ends", async () => {
    const t = await seeded();
    const page = () => Array.from({ length: 5000 }, (_, i) => ({ n: i }));
    let fake = fakeFetch({}, { [CHI]: () => Response.json(page()) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow();
    expect(fake.cityCalls().filter((c) => c.url.host === "data.cityofchicago.org")).toHaveLength(2);
    vi.unstubAllGlobals();
    let next = 0;
    const endless = () => Array.from({ length: 5000 }, () => ({ n: next++ }));
    fake = fakeFetch({}, { [CHI]: () => Response.json(endless()) });
    await expect(t.action(internal.recordsRefresh.run, { paceMs: 0 })).rejects.toThrow();
    expect(fake.cityCalls().filter((c) => c.url.host === "data.cityofchicago.org")).toHaveLength(
      MAX_PAGES,
    );
  });

  it("moves windowStart for a late report of an older crash, and keeps the bake's window", async () => {
    const t = await seeded();
    const { windowStart, windowEnd } = bake(NYC).cornerArgs;
    fakeFetch({ [NYC]: newRows(NYC, 1, "2010-05-04") });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    const nyc = await corner(t, NYC);
    expect(nyc?.windowStart).toBe("2010-05-04");
    expect(nyc?.windowEnd).toBe(windowEnd);
    expect(nyc?.bakeWindow).toEqual({ windowStart, windowEnd });
  });

  it("puts the bake's window back when a same-snapshot re-seed discards a record added mid-seed", async () => {
    const t = await seeded();
    const c = bake(NYC);
    // The re-seed's upsertCorner finds the corner unchanged, then the refresh widens the window.
    expect((await t.mutation(internal.seed.upsertCorner, c.cornerArgs)).change).toBe("unchanged");
    fakeFetch({ [NYC]: newRows(NYC, 1) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect((await corner(t, NYC))?.windowEnd).toBe("2026-12-17");
    await t.mutation(internal.seed.finishRecords, {
      slug: NYC,
      snapshotSha256: c.manifest.sha256,
      sourceKeys: c.records.map((r: { sourceKey: string }) => r.sourceKey),
      discardRefresh: true,
    });
    const nyc = await corner(t, NYC);
    expect(nyc?.windowStart).toBe(c.cornerArgs.windowStart);
    expect(nyc?.windowEnd).toBe(c.cornerArgs.windowEnd);
    expect(nyc?.bakeWindow).toBeUndefined();
    expect(nyc?.refresh).toEqual({ added: 0, changedAt: expect.any(String) });
    await expectTallyCurrent(t, NYC);
  });

  it("rebuilds a dropped tally after the refresh added records", async () => {
    const t = await seeded();
    fakeFetch({ [CHI]: newRows(CHI, 2) });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    await t.run(async (ctx) => {
      for (const table of ["cornerTallies", "cornerPoints"] as const)
        for (const doc of await ctx.db.query(table).collect()) await ctx.db.delete(table, doc._id);
    });
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 2,
      current: 0,
      unusable: 0,
    });
    for (const slug of SLUGS) await expectTallyCurrent(t, slug);
  });

  it("deletes the hidden records of an abandoned seed, so the refresh can add them", async () => {
    const t = await seeded();
    const c = bake(CHI);
    const added = newRows(CHI, 1);
    const key = added.crashes[0][KEY[CHI]] as string;
    // A new bake that holds one more crash is staged, and its seed stops before finishRecords.
    const next = [...c.records, { ...c.records[0], sourceKey: key }];
    const NEXT = "a".repeat(64);
    await t.mutation(internal.seed.upsertCorner, {
      ...c.cornerArgs,
      snapshotSha256: NEXT,
      rowCount: next.length,
      keysSha256: await keyListSha256(next.map((r: { sourceKey: string }) => r.sourceKey)),
    });
    await t.mutation(internal.seed.upsertRecords, {
      slug: CHI,
      snapshotSha256: NEXT,
      fileSha256: NEXT,
      records: next.slice(-1),
    });
    expect((await records(t)).filter((r) => r.sourceKey === key)).toHaveLength(1);
    // The old bake is seeded again: the staged snapshot and its never-shown record go.
    expect((await t.mutation(internal.seed.upsertCorner, c.cornerArgs)).change).toBe("staged");
    expect((await records(t)).filter((r) => r.sourceKey === key)).toHaveLength(0);
    fakeFetch({ [CHI]: added });
    const run = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(run.find((r) => r.slug === CHI)?.inserted).toBe(1);
  });

  it("deletes a never-shown record when a seed finishes without it", async () => {
    const t = await seeded();
    const c = bake(CHI);
    const orphan = { ...c.records[1], sourceKey: "f-orphan" };
    const chi = (await corner(t, CHI))!;
    await t.run(async (ctx) => {
      const { sourceKey, date, ...values } = orphan;
      void values;
      await ctx.db.insert("records", {
        cornerId: chi._id,
        source: "chicago",
        sourceKey,
        occurredAt: Date.parse(date),
        x: 0,
        y: 0,
        collisionType: null,
        vehicles: [],
        pedBike: false,
        removed: true,
        unpublished: true,
      });
    });
    await seed(t, CHI);
    expect((await records(t)).filter((r) => r.sourceKey === "f-orphan")).toHaveLength(0);
  });

  it("reads nothing on a local backend unless run with local: true", async () => {
    expect(isLocalDeployment("http://127.0.0.1:3210")).toBe(true);
    expect(isLocalDeployment("http://localhost:3210/")).toBe(true);
    expect(isLocalDeployment("https://moonlit-salmon-276.convex.cloud")).toBe(false);
    expect(isLocalDeployment("https://127.0.0.1.example.com")).toBe(false);
    expect(isLocalDeployment(undefined)).toBe(false);
    const t = await seeded();
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    const fake = fakeFetch({});
    expect(await t.action(internal.recordsRefresh.run, { paceMs: 0 })).toEqual([]);
    expect(fake.calls).toHaveLength(0);
    const run = await t.action(internal.recordsRefresh.run, { paceMs: 0, local: true });
    expect(run.map((r) => r.ok)).toEqual([true, true]);
  });
});

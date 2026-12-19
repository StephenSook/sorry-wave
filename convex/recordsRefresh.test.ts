// The daily crash-record refresh (convex/recordsRefresh.ts) end to end, on the two real corners
// seeded from the committed files by the seed's own loader. A fake fetch serves the committed
// raw pull, plus new crash rows made for these tests only (copies of real rows under new keys,
// dated after the bake), and records every Sentry check-in.
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { loadCorner, batches, parseSeedArgs, seedCorner } from "../scripts/seed-core.mjs";
import { REASONS, RECORDS_REFRESH_MONITOR } from "./recordsRefresh";
import { cornerTally, scanShown, tallyOf } from "./tallies";
import { refreshedSlug } from "./seed";
import { SOURCES } from "../data/record-checks.mjs";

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

/** A fake fetch: each city's crash and vehicle tables, and Sentry. `fail` answers for a city. */
function fakeFetch(
  extra: Partial<Record<Slug, { crashes: Row[]; vehicles: Row[] }>>,
  fail: Partial<Record<Slug, () => Response>> = {},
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
      return Response.json([...raw(slug, "crashes"), ...more.crashes]);
    }
    const where = url.searchParams.get("$where") ?? "";
    const keys = new Set([...where.matchAll(/'([^']*)'/g)].map((m) => m[1]));
    const rows = [...raw(slug, "vehicles"), ...more.vehicles];
    return Response.json(rows.filter((r) => keys.has(r[KEY[slug]] as string)));
  });
  vi.stubGlobal("fetch", fn);
  return { calls, cityCalls: () => calls.filter((c) => !c.url.host.endsWith("sentry.io")) };
}

const makeTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof makeTest>;

async function seed(t: Test, slug: Slug, extra: Record<string, unknown> = {}) {
  const c = loadCorner(slug, { dataDir: "data", privateDir: undefined });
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

async function seeded() {
  const t = makeTest();
  for (const slug of SLUGS) await seed(t, slug);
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
    expect(sentry.map((c) => c.url.searchParams.get("status"))).toEqual([
      "in_progress",
      "ok",
      "in_progress",
      "ok",
    ]);
    expect(sentry.every((c) => c.url.pathname.includes(`/cron/${RECORDS_REFRESH_MONITOR}/`))).toBe(
      true,
    );
    expect(sentry[0].body).toEqual({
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
    const statuses = fake.calls
      .filter((c) => c.url.host.endsWith("sentry.io"))
      .map((c) => c.url.searchParams.get("status"));
    expect(statuses).toEqual(["in_progress", "error"]);
  });

  // One test a case: each seeds both corners, and four seeds in one test passed 5 s under load.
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
    const onFile = loadCorner("nyc-atlantic-flatbush", { dataDir: "data" }).records[0];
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
    const c = loadCorner("nyc-atlantic-flatbush", { dataDir: "data" });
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
    const c = loadCorner("nyc-atlantic-flatbush", { dataDir: "data" });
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

  it("with discardRefresh clears refresh on a corner that stays on its snapshot", async () => {
    // A late report: its crash date is older than the bake's window end, so windowEnd stays,
    // the re-seed stages nothing, and finishRecords settles the same snapshot.
    const t = await seeded();
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 2, "2021-06-01") });
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    const windowEnd = loadCorner("nyc-atlantic-flatbush", { dataDir: "data" }).cornerArgs.windowEnd;
    expect((await corner(t, "nyc-atlantic-flatbush"))?.windowEnd).toBe(windowEnd);
    const finish = await seed(t, "nyc-atlantic-flatbush", { discardRefresh: true });
    expect(finish.removed).toBe(2);
    expect((await corner(t, "nyc-atlantic-flatbush"))?.refresh).toBeUndefined();
    await expectTallyCurrent(t, "nyc-atlantic-flatbush");
  });

  it("with nothing added, leaves the corner unchanged and keeps checkedAt", async () => {
    const t = await seeded();
    fakeFetch({});
    await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    vi.unstubAllGlobals();
    const before = await corner(t, "nyc-atlantic-flatbush");
    expect(before?.refresh).toEqual({ added: 0, checkedAt: expect.any(String) });
    const c = loadCorner("nyc-atlantic-flatbush", { dataDir: "data" });
    const up = await t.mutation(internal.seed.upsertCorner, c.cornerArgs);
    expect(up.change).toBe("unchanged");
    await seed(t, "nyc-atlantic-flatbush");
    expect(await corner(t, "nyc-atlantic-flatbush")).toEqual(before);
  });

  it("with discardRefresh hides the added records, clears refresh, keeps the tally current", async () => {
    const t = await refreshed();
    const finish = await seed(t, "nyc-atlantic-flatbush", { discardRefresh: true });
    expect(finish.removed).toBe(2);
    const nyc = await corner(t, "nyc-atlantic-flatbush");
    expect(nyc?.refresh).toBeUndefined();
    expect(nyc?.windowEnd).toBe(
      loadCorner("nyc-atlantic-flatbush", { dataDir: "data" }).cornerArgs.windowEnd,
    );
    await expectTallyCurrent(t, "nyc-atlantic-flatbush");
    const shown = await t.run(async (ctx) =>
      (await ctx.db.query("records").collect()).filter(
        (r) => r.addedAt !== undefined && !r.removed,
      ),
    );
    expect(shown).toHaveLength(0);
    // Inserts only: the next run finds the hidden records on file and does not show them again.
    fakeFetch({ "nyc-atlantic-flatbush": newRows("nyc-atlantic-flatbush", 2) });
    const next = await t.action(internal.recordsRefresh.run, { paceMs: 0 });
    expect(next.find((r) => r.slug === "nyc-atlantic-flatbush")?.inserted).toBe(0);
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

// The seed reader verifies each file's digest. Private Georgia files, when supplied, stay
// outside Git. A public checkout tests the unfinished seed and the published verification files.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import type { Infer } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { attributionFor, type snapshotRecord } from "./seed";
import schema from "./schema";
import { modules } from "./test.setup";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { SOURCES } from "../data/record-checks.mjs";
import { batches, cornerSlugs, loadCorner, parseSeedArgs } from "../scripts/seed-core.mjs";

const opts = parseSeedArgs(["--dry-run"]);
const snapshots = cornerSlugs(opts.dataDir).map((slug: string) => loadCorner(slug, opts));
const chicago = "chi-halsted-roosevelt";
const paths = ["/proof", "/stats", `/corners/${chicago}`, `/corners/${chicago}/counts`];

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
type TestDb = ReturnType<typeof setup>;

async function seed(t: TestDb, snapshot: ReturnType<typeof loadCorner>) {
  const { slug, cornerArgs, records, manifest } = snapshot;
  const { cornerId } = await t.mutation(internal.seed.upsertCorner, cornerArgs);
  if (records) {
    for (const batch of batches(records)) {
      await t.mutation(internal.seed.upsertRecords, {
        slug,
        snapshotSha256: manifest.sha256,
        fileSha256: manifest.sha256,
        records: batch,
      });
    }
    await t.mutation(internal.seed.finishRecords, {
      slug,
      snapshotSha256: manifest.sha256,
      sourceKeys: records.map((r: Infer<typeof snapshotRecord>) => r.sourceKey),
    });
  }
  return cornerId;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("recounts every visible snapshot, including private files when seeded, and runs parity", async () => {
  const t = setup();
  const empty = await t.query(api.proof.summary, {});
  expect(empty.kernelParity).toBeNull();
  expect(empty.whatIsReal.find((row) => row.status === "real")?.items).toEqual([]);
  for (const snapshot of snapshots) await seed(t, snapshot);
  const result = await t.query(api.proof.summary, {});
  expect(result.kernelHash).toBe(KERNEL_SHA256);
  expect(result.kernelParity).toEqual({ slug: chicago, matches: true });
  expect(result.whatIsReal).toEqual([
    { status: "real", items: ["Crash counts", "Kernel parity"] },
    { status: "replayed", items: ["Generated speech transcripts"] },
  ]);
  const visible = snapshots.filter((s) => s.records);
  expect(visible.length).toBeGreaterThan(0);
  expect(result.corners.map((c) => c.slug)).toEqual(visible.map((s) => s.slug));
  let total = 0;
  for (const { slug, records, manifest: m, cornerArgs } of snapshots) {
    const live = await t.query(api.corners.live, { slug });
    const corner = result.corners.find((c) => c.slug === slug);
    if (!m.records_in_repo) {
      const verified = JSON.parse(
        readFileSync(join(opts.dataDir, "snapshots", slug, "verification.json"), "utf8"),
      );
      expect(verified).toMatchObject({ sha256: m.sha256, row_count: m.row_count });
    }
    if (!records) {
      expect(m.records_in_repo).toBe(false);
      expect(live).toBeNull();
      expect(corner).toBeUndefined();
      expect((await t.fetch(`/corners/${slug}`)).status).toBe(404);
      continue;
    }
    const count = m.records_in_repo
      ? records.filter((r: Infer<typeof snapshotRecord>) => Math.hypot(r.x, r.y) <= m.radius_m)
          .length
      : m.row_count;
    expect(corner).toMatchObject({
      slug,
      city: cornerArgs.city,
      radiusM: m.radius_m,
      recordsTotal: count,
      windowStart: m.window_start,
      windowEnd: m.window_end,
      snapshotSha256: m.sha256,
      retrievedAt: m.retrieved_at,
      attribution: attributionFor(SOURCES[slug], m.retrieved_at),
    });
    expect(live?.recordsTotal).toBe(count);
    const counts = await t.fetch(`/corners/${slug}/counts`);
    expect(await counts.json()).toEqual({
      radius_m: m.radius_m,
      records: count,
      window_start: m.window_start,
      window_end: m.window_end,
      snapshot_sha256: m.sha256,
      // No refresh has run: on file as of the bake's retrieval.
      as_of: m.retrieved_at,
    });
    total += count;
    console.log(
      `proof: ${slug} checked ${count} records against ${m.records_in_repo ? "file" : "manifest"}`,
    );
  }
  expect(await (await t.fetch("/stats")).json()).toEqual({
    corners: visible.length,
    records: total,
    as_of: visible
      .map((s) => s.manifest.retrieved_at)
      .reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)),
  });
  expect(await (await t.fetch("/proof")).json()).toEqual(result);
}, 20000);

it("keeps the active retrieval time through staging and recounts after a removal", async () => {
  const t = setup();
  const snapshot = snapshots.find((s) => s.slug === chicago)!;
  const id = await seed(t, snapshot);
  const { manifest: m, cornerArgs } = snapshot;
  const active = await t.run(async (ctx) => ctx.db.get("corners", id));
  expect(active?.retrievedAt).toBe(m.retrieved_at);
  // Test data: an older seed with no date and no stored tally, one removed row and a pending
  // update.
  await t.run(async (ctx) => {
    await ctx.db.patch("corners", id, { retrievedAt: undefined });
    for (const tally of await ctx.db.query("cornerTallies").collect())
      await ctx.db.delete("cornerTallies", tally._id);
    const first = await ctx.db.query("records").first();
    await ctx.db.patch("records", first!._id, { removed: true });
  });
  await t.mutation(internal.seed.upsertCorner, {
    ...cornerArgs,
    snapshotSha256: "e".repeat(64),
    retrievedAt: "2027-01-02T00:00:00Z",
  });
  const summary = await t.query(api.proof.summary, {});
  expect(summary.corners[0]).toMatchObject({
    retrievedAt: m.retrieved_at,
    recordsTotal: m.row_count - 1,
    snapshotSha256: m.sha256,
  });
  expect((await t.query(api.corners.live, { slug: chicago }))?.recordsTotal).toBe(m.row_count - 1);
});

it("serves only metadata and exact counts, with JSON 404s for unknown or malformed paths", async () => {
  const t = setup();
  const snapshot = snapshots.find((s) => s.slug === chicago)!;
  const { manifest: m } = snapshot;
  await seed(t, snapshot);
  const response = await t.fetch(paths[3]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    radius_m: 40,
    records: m.row_count,
    window_start: m.window_start,
    window_end: m.window_end,
    snapshot_sha256: m.sha256,
    as_of: m.retrieved_at,
  });
  const metadata = await (await t.fetch(paths[2])).json();
  expect(metadata).toMatchObject({
    slug: chicago,
    city: snapshot.cornerArgs.city,
    snapshot_sha256: m.sha256,
    retrieved_at: m.retrieved_at,
  });
  expect(metadata).not.toHaveProperty("records");
  for (const path of [
    "/corners/unknown",
    "/corners/unknown/counts",
    paths[3] + "/extra",
    "/corners/%2F",
  ]) {
    const r = await t.fetch(path);
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(await r.json()).toHaveProperty("error");
  }
});

it("keeps room keys, account words and account locations out of every response", async () => {
  const t = setup();
  const cornerId = await seed(
    t,
    snapshots.find((s) => s.slug === chicago)!,
  );
  // Test data. Accounts locate a turn by leg and movement. They have no x/y columns.
  const keyHash = "ab".repeat(32);
  const words = "testquartzword";
  const fromLeg = "testquartzleg";
  await t.run(async (ctx) => {
    const roomId = await ctx.db.insert("rooms", {
      cornerId,
      kind: "public",
      keyHash,
      expiresAt: Date.now() + 60000,
      live: { words, engine: "typed", updatedAt: Date.now(), progress: 0.123456789, fromLeg },
    });
    await ctx.db.insert("accounts", {
      cornerId,
      roomId,
      pile: "public",
      seat: "walker",
      fromLeg,
      movement: "LEFT",
      movementKey: fromLeg + ":LEFT",
      monthBucket: "2026-12",
      engine: "typed",
      status: "published",
      wordsKept: words,
      parseVersion: 1,
      kernelHash: KERNEL_SHA256,
    });
  });
  const forbidden = [
    keyHash,
    words,
    fromLeg,
    "0.123456789",
    '"keyHash"',
    '"wordsKept"',
    '"x":',
    '"y":',
    '"keysSha256"',
  ];
  const planted = await t.run(async (ctx) => [
    await ctx.db.query("accounts").first(),
    await ctx.db.query("rooms").first(),
  ]);
  for (const token of forbidden.slice(0, 4)) expect(JSON.stringify(planted)).toContain(token);
  const bodies = [JSON.stringify(await t.query(api.proof.summary, {}))];
  for (const path of [...paths, "/health", "/corners/missing"]) {
    const response = await t.fetch(path);
    expect(response.status).toBe(path === "/corners/missing" ? 404 : 200);
    bodies.push(await response.text());
  }
  for (const body of bodies) {
    expect(body.length).toBeGreaterThan(0);
    for (const token of forbidden) expect(body.includes(token)).toBe(false);
  }
  console.log(
    `proof: scanned ${bodies.length} response bodies for ${forbidden.length} private values or fields`,
  );
});

it("keeps Georgia points confined to the switched pile, even with public counts", async () => {
  const t = setup();
  const ga = snapshots.find((s) => !s.manifest.records_in_repo)!;
  const { slug, manifest, records } = ga;
  await seed(t, ga);
  // A public checkout has only a staged Georgia corner. Use a test-only point for the
  // switch check there, never for a snapshot recount.
  if (!records) {
    await t.run(async (ctx) => {
      const corner = (await ctx.db.query("corners").first())!;
      await ctx.db.patch("corners", corner._id, { staging: undefined });
      await ctx.db.insert("records", {
        cornerId: corner._id,
        source: "gdot",
        sourceKey: "test-switch",
        removed: false,
        x: 1.23456789,
        y: 0,
        occurredAt: 0,
        collisionType: null,
        pedBike: null,
        vehicles: [],
      });
    });
  }
  for (const flag of ["0", "1"]) {
    vi.stubEnv("SW_GDOT_PUBLIC", flag);
    const pile = await t.query(api.corners.pile, { slug });
    const point = records?.[0].x ?? 1.23456789;
    expect(pile?.records.some((r) => r.x === point)).toBe(flag === "1");
    const summary = await t.query(api.proof.summary, {});
    expect(/"(x|y)"\s*:/.test(JSON.stringify(summary))).toBe(false);
    if (records) expect(summary.corners[0].recordsTotal).toBe(manifest.row_count);
    for (const path of ["/proof", "/stats", `/corners/${slug}`, `/corners/${slug}/counts`]) {
      const response = await t.fetch(path);
      expect(response.status).toBe(200);
      expect(/"(x|y)"\s*:/.test(await response.text())).toBe(false);
    }
  }
});

it("shares 600 GETs across the API, refuses the 601st and resets next minute", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 17));
  vi.spyOn(Math, "random").mockReturnValue(0);
  const t = setup();
  for (let i = 0; i < 600; i++) {
    const r = await t.fetch(paths[i % paths.length]);
    expect(r.status).toBe(i % paths.length < 2 ? 200 : 404);
  }
  expect((await t.fetch("/stats")).status).toBe(429);
  for (const path of paths) expect((await t.fetch(path)).status).toBe(429);
  expect(await (await t.fetch("/health")).json()).toEqual({ ok: true });
  vi.advanceTimersByTime(61000);
  expect((await t.fetch("/stats")).status).toBe(200);
}, 15000);

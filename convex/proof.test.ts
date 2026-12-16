// Tests for proof.kernelParity (convex/proof.ts) on the committed judge-door snapshot
// (data/snapshots/chi-halsted-roosevelt/records.json, real City of Chicago rows).
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { keyListSha256 } from "../data/record-checks.mjs";

const SLUG = "chi-halsted-roosevelt";
const SHA = "7748f1ebc4bdbd3782e37495af9053e2724c7b9542ed4e71374f96e2720c7b3b";
const ROWS = JSON.parse(
  readFileSync(new URL(`../data/snapshots/${SLUG}/records.json`, import.meta.url), "utf8"),
) as { sourceKey: string }[];

async function seedJudgeDoor() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.seed.upsertCorner, {
    slug: SLUG,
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
    rowCount: ROWS.length,
    keysSha256: await keyListSha256(ROWS.map((r) => r.sourceKey)),
  });
  await t.mutation(internal.seed.upsertRecords, {
    slug: SLUG,
    snapshotSha256: SHA,
    fileSha256: SHA,
    records: ROWS as never,
  });
  await t.mutation(internal.seed.finishRecords, {
    slug: SLUG,
    snapshotSha256: SHA,
    sourceKeys: ROWS.map((r) => r.sourceKey),
  });
  return t;
}

describe("proof.kernelParity", () => {
  it("counts the three most common movements at the judge door with the kernel, equal to a plain recount", async () => {
    const t = await seedJudgeDoor();
    const parity = await t.query(api.proof.kernelParity, {});
    const live = await t.query(api.corners.live, { slug: SLUG });
    expect(parity?.slug).toBe(SLUG);
    expect(parity?.kernelHash).toBe(KERNEL_SHA256);
    expect(parity?.records).toBe(384);
    expect(parity?.keys).toHaveLength(3);
    expect(parity?.counts).toEqual(parity?.keys.map((k) => live?.byMovement[k]));
    expect(parity?.recount).toEqual(parity?.counts);
    // The three most common: no other movement key has more records than the third.
    const others = Object.entries(live?.byMovement ?? {})
      .filter(([k]) => !parity?.keys.includes(k))
      .map(([, n]) => n);
    expect(Math.max(...others)).toBeLessThanOrEqual(parity?.counts[2] ?? 0);
    expect(parity?.counts[2]).toBeGreaterThan(0);
  });

  it("counts the keys it is given, 0 for a leg the corner does not have", async () => {
    const t = await seedJudgeDoor();
    const parity = await t.query(api.proof.kernelParity, {
      keys: ["roosevelt-w:LEFT", "halsted-n:U_TURN", "frey-nw:LEFT"],
    });
    const live = await t.query(api.corners.live, { slug: SLUG });
    expect(parity?.counts).toEqual([
      live?.byMovement["roosevelt-w:LEFT"],
      live?.byMovement["halsted-n:U_TURN"] ?? 0,
      0,
    ]);
    expect(parity?.recount).toEqual(parity?.counts);
  });

  it("is null before the judge door is seeded", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.proof.kernelParity, {})).toBeNull();
  });
});

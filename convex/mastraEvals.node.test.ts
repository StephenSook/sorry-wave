// Our street and movement scorers, run as a Mastra workflow over the generated-speech fixtures.
// Mastra needs Node APIs, so this file is in the "convex-node" Vitest project. Storage goes
// through the internal mutation in convex/mastraStorage.ts, as it does on a deployment.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { instantiateKernel } from "./kernel";
import { readTranscript, type FixtureRow } from "./mastraEvals";
import { scoreRows } from "./mastraEvalRun";
import { CORNER_LEXICONS } from "./parse/corners";
import schema from "./schema";
import { modules } from "./test.setup";
import { SPEECH_ROWS } from "../data/evals/speech/rows";
import { cornerSlugs, loadCorner, parseSeedArgs } from "../scripts/seed-core.mjs";

const CORNERS = [...new Set(SPEECH_ROWS.map((row) => row.corner))];
const opts = parseSeedArgs(["--dry-run"]);

// The run makes no network call: no Mastra telemetry, no model, storage in process.
let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in this test"));
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

/** The fixture corners, with their published legs and no records. */
async function seeded(slugs: string[] = CORNERS) {
  const t = convexTest(schema, modules);
  const known = new Set(cornerSlugs(opts.dataDir));
  for (const slug of slugs) {
    expect(known.has(slug), slug).toBe(true);
    const { cornerArgs } = loadCorner(slug, opts);
    await t.mutation(internal.seed.upsertCorner, { ...cornerArgs, createOnly: true });
  }
  return t;
}

/** Every fixture's truth and this code's reading of it. */
async function rows(): Promise<FixtureRow[]> {
  return await (await seeded()).query(internal.mastraEvals.fixtures, {});
}

const tallies = (scores: Awaited<ReturnType<typeof scoreRows>>["scores"]) => ({
  legMatch: scores.legMatch.right,
  movementMatch: scores.movementMatch.right,
  streetResolved: scores.streetResolved.right,
});

it("runs the three scorers as a Mastra workflow over every fixture and records the run", async () => {
  const t = await seeded();
  expect(await t.query(api.mastraEvals.latest, {})).toBeNull();
  const done = await t.action(internal.mastraEvalRun.run, {});
  expect(done.status).toBe("success");

  const latest = await t.query(api.mastraEvals.latest, {});
  expect(latest?.runId).toBe(done.runId);
  expect(latest?.fixtures).toBe(SPEECH_ROWS.length);
  expect(SPEECH_ROWS.length).toBeGreaterThanOrEqual(228);
  const all = { right: SPEECH_ROWS.length, n: SPEECH_ROWS.length };
  expect(latest?.scores).toEqual({ legMatch: all, movementMatch: all, streetResolved: all });

  // Mastra's own store holds the run under the same id, and nothing else was written there.
  const snapshots = await t.run(async (ctx) => ctx.db.query("mastra_workflow_snapshots").collect());
  expect(snapshots.map((row) => row.run_id)).toEqual([done.runId]);
  const recorded = await t.run(async (ctx) => ctx.db.query("mastraEvalRuns").collect());
  expect(recorded).toHaveLength(1);
  expect(recorded[0].misses).toEqual([]);
});

it("a planted wrong leg lowers legMatch, and only legMatch", async () => {
  const fixtures = await rows();
  const clean = await scoreRows(fixtures);
  const n = fixtures.length;
  expect(tallies(clean.scores)).toEqual({ legMatch: n, movementMatch: n, streetResolved: n });

  const planted = structuredClone(fixtures);
  planted[0].truth.pairs = ["chastain-e>frey-nw"];
  planted[0].truth.status = "placed";
  const scored = await scoreRows(planted);
  expect(tallies(scored.scores)).toEqual({ legMatch: n - 1, movementMatch: n, streetResolved: n });
  expect(scored.misses).toEqual([{ id: fixtures[0].id, scorer: "legMatch" }]);
});

it("a planted wrong turn lowers movementMatch, and a planted street lowers streetResolved", async () => {
  const fixtures = await rows();
  const n = fixtures.length;
  const planted = structuredClone(fixtures);
  planted[3].truth.movement = planted[3].truth.movement === "LEFT" ? "RIGHT" : "LEFT";
  planted[7].truth.streets = [...planted[7].truth.streets, "barrett-lakes"].sort();
  const scored = await scoreRows(planted);
  expect(tallies(scored.scores)).toEqual({
    legMatch: n,
    movementMatch: n - 1,
    streetResolved: n - 1,
  });
  expect(scored.misses).toEqual([
    { id: fixtures[3].id, scorer: "movementMatch" },
    { id: fixtures[7].id, scorer: "streetResolved" },
  ]);
});

it("a transcript that loses a street or the turn is scored down from the reading side", async () => {
  const kernel = await instantiateKernel();
  const fixtures = await rows();
  const at = fixtures.findIndex((row) => row.id.startsWith("stress-macos-say:"));
  const row = SPEECH_ROWS.find((r) => r.id === fixtures[at].id)!;
  const { cornerArgs } = loadCorner(row.corner, opts);
  const legs = (cornerArgs.legs as { legId: string; bearingDeg: number }[]).map((l) => ({
    legId: l.legId,
    bearingDeg: l.bearingDeg,
  }));
  // Every name of the corner's second street, cut from the transcript.
  const second = CORNER_LEXICONS[row.corner].streets.find((s) => s.id === "frey")!;
  let heard = row.heard;
  for (const name of second.variants) heard = heard.replace(new RegExp(`\\b${name}\\b`, "gi"), "");
  expect(heard).not.toBe(row.heard);
  const lost = structuredClone(fixtures);
  lost[at].reading = readTranscript(kernel, legs, CORNER_LEXICONS[row.corner], heard);
  const scored = await scoreRows(lost);
  expect(scored.scores.streetResolved.right).toBe(fixtures.length - 1);
  expect(scored.misses).toContainEqual({ id: fixtures[at].id, scorer: "streetResolved" });

  const silent = structuredClone(fixtures);
  silent[at].reading = readTranscript(
    kernel,
    legs,
    CORNER_LEXICONS[row.corner],
    "Chastain and Frey.",
  );
  const none = await scoreRows(silent);
  expect(none.scores.movementMatch.right).toBe(fixtures.length - 1);
  expect(none.scores.legMatch.right).toBe(fixtures.length - 1);
});

it("refuses to record a run that scored no rows, or a scorer short of the rest", async () => {
  const t = await seeded();
  const zero = { right: 0, n: 0 };
  await expect(
    t.mutation(internal.mastraEvals.record, {
      runId: "r",
      fixtures: 0,
      scores: { legMatch: zero, movementMatch: zero, streetResolved: zero },
      misses: [],
    }),
  ).rejects.toThrow(/every fixture row/);
  const full = { right: 228, n: 228 };
  await expect(
    t.mutation(internal.mastraEvals.record, {
      runId: "r",
      fixtures: 228,
      scores: { legMatch: full, movementMatch: full, streetResolved: { right: 1, n: 1 } },
      misses: [],
    }),
  ).rejects.toThrow(/every fixture row/);
  expect(await t.query(api.mastraEvals.latest, {})).toBeNull();
});

it("a deployment missing a fixture corner fails the run and records nothing", async () => {
  const t = await seeded(CORNERS.slice(1));
  await expect(t.action(internal.mastraEvalRun.run, {})).rejects.toThrow(/not on this deployment/);
  expect(await t.query(api.mastraEvals.latest, {})).toBeNull();
});

it("turns Mastra's telemetry off when the module loads", async () => {
  await import("./mastraEvalRun");
  expect(process.env.MASTRA_TELEMETRY_DISABLED).toBe("1");
});

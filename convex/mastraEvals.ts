/**
 * What the deployed parser and geometry kernel read from every generated-speech fixture, and
 * the record of each Mastra scoring run (convex/mastraEvalRun.ts). The truth for each row is
 * written by hand (data/evals/speech/expected.ts). No file here imports Mastra: Mastra runs
 * only in the Node action, and this public query reads the runs it recorded.
 */
import { v, type Infer } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { getKernel } from "./kernel";
import { CORNER_LEXICONS } from "./parse/corners";
import { parseFinal } from "./parse/grammar";
import { findStreets, type CornerLexicon } from "./parse/lexicon";
import type { SorryKernel } from "../src/kernel/api";
import { placeMovement, type PlaceLeg } from "../src/kernel/place";
import { EXPECTED, type SpeechRow } from "../data/evals/speech/expected";
import { SPEECH_ROWS } from "../data/evals/speech/rows";

/** At most this many missed rows are kept per run. */
export const MAX_MISSES = 20;

const reading = v.object({
  /** The turn the parser read, or null when it refused the transcript. */
  movement: v.union(v.string(), v.null()),
  /**
   * Every corner street found in the transcript, sorted: the parser's own street finder, so a
   * transcript that names both streets but no turn still counts as naming both.
   */
  streets: v.array(v.string()),
  /** The kernel's placement status, or "refused" when the parser refused. */
  status: v.string(),
  /** "from>to" for every move the kernel offers, sorted. */
  pairs: v.array(v.string()),
});
const truth = v.object({
  movement: v.string(),
  streets: v.array(v.string()),
  status: v.string(),
  pairs: v.array(v.string()),
});
export const fixtureRow = v.object({ id: v.string(), truth, reading });
export type Reading = Infer<typeof reading>;
export type Truth = Infer<typeof truth>;
export type FixtureRow = Infer<typeof fixtureRow>;

const tally = v.object({ right: v.number(), n: v.number() });
export const scores = v.object({
  legMatch: tally,
  movementMatch: tally,
  streetResolved: tally,
});
export const miss = v.object({ id: v.string(), scorer: v.string() });
export type Scores = Infer<typeof scores>;

/** What the deployed code reads from one transcript at one corner. */
export function readTranscript(
  kernel: SorryKernel,
  legs: PlaceLeg[],
  lexicon: CornerLexicon,
  heard: string,
): Reading {
  const streets = [...new Set(findStreets(heard, lexicon).map((hit) => hit.streetId))].sort();
  const parsed = parseFinal(heard, lexicon);
  if (parsed.kind === "refusal") return { movement: null, streets, status: "refused", pairs: [] };
  const placed = placeMovement(kernel, legs, parsed);
  const moves =
    placed.status === "placed"
      ? [placed.move]
      : placed.status === "ambiguous"
        ? placed.options
        : [];
  return {
    movement: parsed.movement,
    streets,
    status: placed.status,
    pairs: moves.map((m) => `${m.fromLeg}>${m.toLeg}`).sort(),
  };
}

/** A row's hand-written truth: the turn from the fixture, the rest from the sentence's entry. */
export function truthOf(row: SpeechRow): Truth {
  const want = Object.prototype.hasOwnProperty.call(EXPECTED, row.said)
    ? EXPECTED[row.said]
    : undefined;
  if (want === undefined) throw new Error(`no written truth for a ${row.corner} fixture sentence`);
  return {
    movement: row.expect,
    streets: [...want.streets].sort(),
    status: want.status,
    pairs: [...want.pairs].sort(),
  };
}

/** Every fixture's truth and what this deployment reads from it, with the corners' stored legs. */
export const fixtures = internalQuery({
  args: {},
  returns: v.array(fixtureRow),
  handler: async (ctx) => {
    const { kernel } = await getKernel();
    const legs = new Map<string, PlaceLeg[]>();
    for (const slug of new Set(SPEECH_ROWS.map((row) => row.corner))) {
      const corner = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (corner === null) throw new Error(`corner ${slug} is not on this deployment`);
      legs.set(
        slug,
        corner.legs.map((l) => ({ legId: l.legId, bearingDeg: l.bearingDeg })),
      );
    }
    return SPEECH_ROWS.map((row) => {
      const lexicon = Object.prototype.hasOwnProperty.call(CORNER_LEXICONS, row.corner)
        ? CORNER_LEXICONS[row.corner]
        : undefined;
      if (lexicon === undefined) throw new Error(`no lexicon for corner ${row.corner}`);
      return {
        id: row.id,
        truth: truthOf(row),
        reading: readTranscript(kernel, legs.get(row.corner)!, lexicon, row.heard),
      };
    });
  },
});

/**
 * Records one finished scoring run, after Mastra reported it succeeded. A run must have scored
 * every fixture row this code bundles with every scorer, each count a whole number from 0 to n.
 */
export const record = internalMutation({
  args: { runId: v.string(), fixtures: v.number(), scores, misses: v.array(miss) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const counts = Object.values(args.scores);
    const whole = (x: number) => Number.isInteger(x) && x >= 0;
    if (
      args.fixtures !== SPEECH_ROWS.length ||
      counts.some((s) => s.n !== args.fixtures || !whole(s.right) || s.right > s.n)
    ) {
      throw new Error("a scoring run must score every fixture row with every scorer");
    }
    await ctx.db.insert("mastraEvalRuns", {
      ...args,
      misses: args.misses.slice(0, MAX_MISSES),
      at: Date.now(),
    });
    return null;
  },
});

/** The newest scoring run, for /proof: its Mastra run id, when it ran, and each scorer's tally. */
export const latest = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ runId: v.string(), at: v.number(), fixtures: v.number(), scores }),
  ),
  handler: async (ctx) => {
    const run = await ctx.db.query("mastraEvalRuns").order("desc").first();
    if (run === null) return null;
    return { runId: run.runId, at: run.at, fixtures: run.fixtures, scores: run.scores };
  },
});

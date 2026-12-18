"use node";
/**
 * Our street and movement scorers, run as a Mastra workflow over the generated-speech fixtures.
 * Two steps: read every fixture with the deployed parser and kernel (convex/mastraEvals.ts), then
 * score each row with three Mastra scorers. The scorers are plain functions (no model call,
 * nothing billed). The action records a score only when Mastra's store holds the run as a
 * success, and records the result Mastra saved, so a run whose state did not save shows no score. Run state goes through `ctx` to an
 * internal mutation (convex/mastraStorage.ts), so no admin key and no public storage function
 * exist. Mastra's usage telemetry switch is set below, before this code calls any Mastra function;
 * Mastra reads it each time it would send.
 */
process.env.MASTRA_TELEMETRY_DISABLED = "1";

import { ConvexStore } from "@mastra/convex";
import { createScorer } from "@mastra/core/evals";
import { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import type { FixtureRow, Reading, Scores, Truth } from "./mastraEvals";

const WORKFLOW = "speechEvals";

/** Mastra's storage client: the same methods as Mastra's admin client. */
type StoreClient = Extract<
  ConstructorParameters<typeof ConvexStore>[0],
  { client: unknown }
>["client"];

/**
 * Mastra's storage client, with every call made through this action's `ctx` to the internal
 * storage mutation. Calls to other Convex functions are refused: the workflow store needs none.
 */
function inProcessClient(ctx: ActionCtx): StoreClient {
  async function callStorageRaw(request: unknown) {
    const response = (await ctx.runMutation(internal.mastraStorage.handle, request)) as {
      ok?: boolean;
      error?: string;
      result?: unknown;
      hasMore?: boolean;
      continuationCursor?: string | null;
    } | null;
    if (!response?.ok) throw new Error(response?.error ?? "Mastra storage call failed");
    return {
      result: response.result,
      hasMore: response.hasMore,
      continuationCursor: response.continuationCursor,
    };
  }
  const refuse = (kind: string) => async (path: string) => {
    throw new Error(`Mastra storage: ${kind} ${path} is not available in process`);
  };
  const client = {
    callStorageRaw,
    callStorage: async (request: unknown) => (await callStorageRaw(request)).result,
    callAction: refuse("action"),
    callMutation: refuse("mutation"),
    callQuery: refuse("query"),
  };
  return client as unknown as StoreClient;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A Mastra scorer that gives 1 when `right` holds for a row's reading and truth, else 0. */
function scorer(id: string, description: string, right: (got: Reading, want: Truth) => boolean) {
  return createScorer<{ id: string }, Reading>({ id, description }).generateScore(({ run }) =>
    right(run.output, run.groundTruth as Truth) ? 1 : 0,
  );
}

export const SCORERS = {
  legMatch: scorer(
    "leg-match",
    "The kernel offers exactly the approach and exit legs written for the sentence",
    (got, want) => got.status === want.status && same(got.pairs, want.pairs),
  ),
  movementMatch: scorer(
    "movement-match",
    "The parser reads the turn written for the sentence",
    (got, want) => got.movement === want.movement,
  ),
  streetResolved: scorer(
    "street-resolved",
    "The parser finds every corner street the sentence names, however the transcript spells it",
    (got, want) => same(got.streets, want.streets),
  ),
} satisfies Record<keyof Scores, unknown>;

/** Runs every scorer on every row: each scorer's right count, and the rows each one missed. */
export async function scoreRows(rows: FixtureRow[]) {
  const scores = {} as Scores;
  const misses: { id: string; scorer: string }[] = [];
  for (const name of Object.keys(SCORERS) as (keyof Scores)[]) {
    let right = 0;
    for (const row of rows) {
      const result = await SCORERS[name].run({
        input: { id: row.id },
        output: row.reading,
        groundTruth: row.truth,
      });
      if (result.score === 1) right += 1;
      else misses.push({ id: row.id, scorer: name });
    }
    scores[name] = { right, n: rows.length };
  }
  return { fixtures: rows.length, scores, misses };
}

const list = z.array(z.string());
const rowSchema = z.object({
  id: z.string(),
  truth: z.object({ movement: z.string(), streets: list, status: z.string(), pairs: list }),
  reading: z.object({
    movement: z.string().nullable(),
    streets: list,
    status: z.string(),
    pairs: list,
  }),
});
const tally = z.object({ right: z.number(), n: z.number() });
const summarySchema = z.object({
  fixtures: z.number(),
  scores: z.object({ legMatch: tally, movementMatch: tally, streetResolved: tally }),
  misses: z.array(z.object({ id: z.string(), scorer: z.string() })),
});

/** The workflow, built per action so its steps reach Convex through this action's `ctx`. */
function mastraFor(ctx: ActionCtx) {
  const read = createStep({
    id: "read",
    inputSchema: z.object({}),
    outputSchema: z.object({ rows: z.array(rowSchema) }),
    execute: async () => ({ rows: await ctx.runQuery(internal.mastraEvals.fixtures, {}) }),
  });
  const score = createStep({
    id: "score",
    inputSchema: z.object({ rows: z.array(rowSchema) }),
    outputSchema: summarySchema,
    execute: async ({ inputData }) => await scoreRows(inputData.rows),
  });
  const workflow = createWorkflow({
    id: "speech-evals",
    inputSchema: z.object({}),
    outputSchema: summarySchema,
  })
    .then(read)
    .then(score)
    .commit();
  const storage = new ConvexStore({ id: "convex-in-process", client: inProcessClient(ctx) });
  return new Mastra({ storage, workflows: { [WORKFLOW]: workflow }, scorers: SCORERS });
}

/** One scoring run, from the daily cron or `npx convex run mastraEvalRun:run`. */
export const run = internalAction({
  args: {},
  returns: v.object({ runId: v.string(), status: v.string() }),
  handler: async (ctx): Promise<{ runId: string; status: string }> => {
    const workflow = mastraFor(ctx).getWorkflow(WORKFLOW);
    const run = await workflow.createRun();
    const result = await run.start({ inputData: {} });
    if (result.status !== "success") {
      const error = "error" in result ? result.error : undefined;
      // Mastra hands back the step's error serialized: an object with a message.
      const cause =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : String(error ?? "no error");
      throw new Error(`Mastra scoring run ${run.runId} ended ${result.status}: ${cause}`);
    }
    // A save that fails makes start() throw, but a save lost while answering that it worked
    // still reports success. So read the run back from Mastra's store: only a run saved as a
    // success records a score, and the counts recorded are the ones Mastra saved.
    const stored = await workflow.getWorkflowRunById(run.runId, { fields: ["result"] });
    if (stored === null || stored.isFromInMemory === true || stored.status !== "success") {
      const read = stored === null ? "missing" : stored.isFromInMemory ? "unsaved" : stored.status;
      throw new Error(`Mastra scoring run ${run.runId} finished, but its saved state is ${read}`);
    }
    const summary = summarySchema.parse(stored.result);
    await ctx.runMutation(internal.mastraEvals.record, { runId: run.runId, ...summary });
    return { runId: run.runId, status: result.status };
  },
});

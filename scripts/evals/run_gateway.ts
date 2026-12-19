// The model street check (convex/parse/gatewayCheck.ts) on recorded Gateway answers.
// Run from the repo root:
//   npm run evals:gateway                    replay the recordings and write the results
//   npm run evals:gateway -- --check         replay, and fail on a stale recording or result
//   npm run evals:gateway -- --record dev    call the Gateway for the dev set (paid)
//   npm run evals:gateway -- --record setB   call it for set B, once (paid)
//   npm run evals:gateway -- --record dev --model assemblyai-gemma-4-31b --max-usd 1
//                                            the same for a candidate model, with a spend stop
// A candidate gets the live model's frozen prompt, and its files sit in candidates/<model>/. The
// site never calls it. compare.json holds the rule for a switch, written before its first call.
//
// Recording needs ASSEMBLYAI_API_KEY in the environment. Replaying needs no key and no network.
//
// The dev set is our own generated-speech fixtures, never set B. The prompt was written and
// adjusted on the dev set only. Set B is recorded once; a second recording is refused unless it
// gives a reason, which is kept in setB-runs.json and shown beside the score.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import {
  GATEWAY_MAX_OUTPUT_TOKENS,
  GATEWAY_MODEL,
  GATEWAY_URL,
  GATEWAY_USD_PER_MILLION,
  gatewayRequest,
  readProposal,
  validateProposal,
  withModelCheck,
  type Check,
  GATEWAY_TIMEOUT_MS,
} from "../../convex/parse/gatewayCheck";
import { parseFinal, type Maneuver } from "../../convex/parse/grammar";
import type { CornerLexicon } from "../../convex/parse/lexicon";
import {
  buildCorner,
  grammarReader,
  outcome,
  readItems,
  score,
  type Item,
  type Reader,
} from "./run_text";

const DIR = "data/evals/gateway/";
const PACE_MS = 2500; // The Gateway allows 30 requests a minute per model.
const TIMEOUT_MS = 20_000;
const ATTEMPTS = 3;

/** One model's recordings, and its list price in US dollars per million tokens. */
export interface Run {
  model: string;
  dir: string;
  usd: { input: number; output: number };
}
const LIVE: Run = { model: GATEWAY_MODEL, dir: DIR, usd: GATEWAY_USD_PER_MILLION };
/** Prices from the Gateway's own GET /v1/models, read 2026-12-19. */
const CANDIDATES: Run[] = [
  {
    model: "assemblyai-gemma-4-31b",
    dir: `${DIR}candidates/assemblyai-gemma-4-31b/`,
    usd: { input: 0.35, output: 1 },
  },
];

export interface Recorded {
  id: string;
  model: string;
  requestSha256: string;
  status: number;
  content: string;
  inputTokens: number;
  outputTokens: number;
  /** Milliseconds from sending the request to reading the answer, on the last attempt. */
  latencyMs?: number;
  attempts?: number;
}

interface Case {
  id: string;
  text: string;
  corner: CornerLexicon;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function requestSha256(text: string, corner: CornerLexicon, model = GATEWAY_MODEL): string {
  return sha256(JSON.stringify(gatewayRequest(text, corner, model)));
}

/** Everything in a request except the comment and the streets: the frozen prompt. */
const promptSha256 = (model: string) =>
  requestSha256("", { slug: "", streets: [], landmarks: [] }, model);
export const PROMPT_SHA256 = promptSha256(GATEWAY_MODEL);

function devCases(): (Case & { expect: Maneuver })[] {
  const out: (Case & { expect: Maneuver })[] = [];
  for (const file of readdirSync("fixtures/speech")
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const rows = JSON.parse(readFileSync(`fixtures/speech/${file}`, "utf8")).rows as {
      corner: string;
      heard: string;
      expect: Maneuver;
    }[];
    rows.forEach((row, i) => {
      const corner = CORNER_LEXICONS[row.corner];
      if (!corner) throw Error(`${file} row ${i}: unknown corner ${row.corner}`);
      out.push({ id: `${file}#${i}`, text: row.heard, corner, expect: row.expect });
    });
  }
  return out;
}

function setBItems(): Item[] {
  const manifest = JSON.parse(readFileSync("data/evals/setB/manifest.json", "utf8"));
  return readItems(readFileSync("data/evals/setB/items.jsonl"), manifest.sha256);
}

function setBCases(items: Item[]): Case[] {
  return items.map((it) => ({ id: it.id, text: it.text, corner: buildCorner(it.id, it.streets) }));
}

export function readRecording(path: string): Map<string, Recorded> {
  const rows = readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Recorded);
  return new Map(rows.map((r) => [r.id, r]));
}

/** The recorded row for every case, each made from the request this code sends today. */
export function matchRecording(
  cases: Case[],
  recorded: Map<string, Recorded>,
  set: string,
  model = GATEWAY_MODEL,
) {
  if (recorded.size !== cases.length) {
    throw Error(`${set}: ${recorded.size} recorded answers for ${cases.length} comments`);
  }
  for (const c of cases) {
    const row = recorded.get(c.id);
    if (!row) throw Error(`${set}: no recorded answer for ${c.id}`);
    if (row.requestSha256 !== requestSha256(c.text, c.corner, model)) {
      throw Error(
        `${set}: the request for ${c.id} has changed since it was recorded. A changed prompt ` +
          `spends the set B run: record again with a reason (see the header of this file).`,
      );
    }
  }
}

export function checkOf(row: Recorded | undefined, c: Case): Check | null {
  if (!row || row.status !== 200) return null;
  return validateProposal(readProposal(row.content), c.text, c.corner);
}

/** What a model's tokens cost at its list price, in micro-dollars. */
const costOf = (run: Run, input: number, output: number) =>
  input * run.usd.input + output * run.usd.output;

function tally(cases: Case[], recorded: Map<string, Recorded>, run: Run) {
  const reasons: Record<string, number> = {};
  let inputTokens = 0,
    outputTokens = 0,
    failedCalls = 0;
  for (const c of cases) {
    const row = recorded.get(c.id)!;
    inputTokens += row.inputTokens;
    outputTokens += row.outputTokens;
    const check = checkOf(row, c);
    if (!check) failedCalls++;
    const key = check === null ? "CALL_FAILED" : check.ok ? "ACCEPTED" : check.reason;
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  const costMicroUsd = Math.round(costOf(run, inputTokens, outputTokens));
  return {
    calls: cases.length,
    failedCalls,
    reasons,
    inputTokens,
    outputTokens,
    costMicroUsd,
    latency: latencyOf(cases.map((c) => recorded.get(c.id)!)),
  };
}

/** The nearest-rank percentile of sorted values. */
function percentile(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

/**
 * Call times against the site's timeout. Measured from the laptop that recorded the calls,
 * not from Convex, so they show the model's speed, not the site's network.
 */
export function latencyOf(rows: Recorded[]) {
  const ms = rows
    .filter((r) => r.status === 200 && r.latencyMs !== undefined)
    .map((r) => r.latencyMs!)
    .sort((a, b) => a - b);
  if (!ms.length) return null;
  return {
    measured: ms.length,
    p50Ms: percentile(ms, 50),
    p95Ms: percentile(ms, 95),
    maxMs: ms[ms.length - 1],
    timeoutMs: GATEWAY_TIMEOUT_MS,
    overTimeout: ms.filter((m) => m > GATEWAY_TIMEOUT_MS).length,
  };
}

/**
 * Item by item, the grammar alone against the grammar with the model check. Changed: any
 * difference in the arrow drawn, right or not. Fixed: the
 * grammar was not right and the check made it right. Broke: the other way. A check can
 * also add an arrow to a comment labelled with no movement.
 */
export function disagreement(items: Item[], withModel: Reader) {
  const t = {
    changed: 0,
    bothRight: 0,
    fixedFromRefused: 0,
    fixedFromWrong: 0,
    broke: 0,
    neitherRight: 0,
    falseDrawsAdded: 0,
  };
  for (const item of items) {
    const corner = buildCorner(item.id, item.streets);
    if (!isDeepStrictEqual(grammarReader(item, corner), withModel(item, corner))) t.changed++;
    const g = outcome(item);
    const m = outcome(item, withModel);
    if (item.gold.kind === "none") {
      if (g === "clear" && m === "falseDraw") t.falseDrawsAdded++;
    } else if (g === "right" && m === "right") t.bothRight++;
    else if (m === "right") {
      if (g === "refused") t.fixedFromRefused++;
      else t.fixedFromWrong++;
    } else if (g === "right") t.broke++;
    else t.neitherRight++;
  }
  return t;
}

/** The grammar's arrow after one model's recorded check. */
function modelReader(items: Item[], recorded: Map<string, Recorded>): Reader {
  const cases = new Map(setBCases(items).map((c) => [c.id, c]));
  return (item, corner) => {
    const check = checkOf(recorded.get(item.id), cases.get(item.id)!);
    const drawn = withModelCheck(parseFinal(item.text, corner), check);
    return drawn.drawn
      ? { drawn: true, fromStreet: drawn.fromStreet, movement: drawn.movement }
      : { drawn: false };
  };
}

export function setBResult(
  items: Item[],
  recorded: Map<string, Recorded>,
  runs: unknown[],
  run: Run = LIVE,
) {
  const withModel = modelReader(items, recorded);
  return {
    set: "B",
    model: run.model,
    promptSha256: promptSha256(run.model),
    runs: runs.length,
    grammar: score(items),
    withModel: score(items, withModel),
    disagreement: disagreement(items, withModel),
    ...tally(setBCases(items), recorded, run),
  };
}

/**
 * The rule for a switch, written on 2026-12-19 before the candidate's first call. All must hold:
 * on set B, no fewer right, no more wrong and no more false draws than the live model; no item
 * that the live model has right (or leaves clear) that the candidate loses; on the dev set, no
 * fewer movements right and none wrong; every call answered; and no call over the site's timeout.
 */
export function compareModels(
  items: Item[],
  live: Map<string, Recorded>,
  candidate: Map<string, Recorded>,
  dev: { live: ReturnType<typeof devResult>; candidate: ReturnType<typeof devResult> },
  run: Run,
) {
  const readers = [modelReader(items, live), modelReader(items, candidate)];
  const [a, b] = readers.map((r) => score(items, r));
  const better: string[] = [];
  const worse: string[] = [];
  for (const item of items) {
    const good = item.gold.kind === "none" ? "clear" : "right";
    const [was, now] = readers.map((r) => outcome(item, r) === good);
    if (now && !was) better.push(item.id);
    if (was && !now) worse.push(item.id);
  }
  const times = latencyOf([...candidate.values()]);
  const rule = {
    noFewerRight: b.right >= a.right,
    noMoreWrong: b.wrong <= a.wrong,
    noMoreFalseDraws: b.falseDraws <= a.falseDraws,
    noItemWorse: worse.length === 0,
    devNoFewerRight: dev.candidate.modelMovementRight >= dev.live.modelMovementRight,
    devNoneWrong: dev.candidate.modelMovementWrong === 0,
    everyCallAnswered: [...candidate.values()].every((r) => r.status === 200),
    noCallOverTimeout:
      times !== null && times.overTimeout === 0 && dev.candidate.latency?.overTimeout === 0,
  };
  return {
    live: GATEWAY_MODEL,
    candidate: run.model,
    rule,
    switch: Object.values(rule).every(Boolean),
    better,
    worse,
  };
}

function devResult(recorded: Map<string, Recorded>, run: Run = LIVE) {
  const cases = devCases();
  matchRecording(cases, recorded, "dev", run.model);
  let grammarRight = 0,
    modelRight = 0,
    modelWrong = 0;
  for (const c of cases) {
    const grammar = parseFinal(c.text, c.corner);
    if (grammar.kind === "movement" && grammar.movement === c.expect) grammarRight++;
    const check = checkOf(recorded.get(c.id), c);
    if (check?.ok) {
      if (check.movement === c.expect) modelRight++;
      else modelWrong++;
    }
  }
  return {
    set: "dev",
    model: run.model,
    promptSha256: promptSha256(run.model),
    n: cases.length,
    grammarMovementRight: grammarRight,
    modelMovementRight: modelRight,
    modelMovementWrong: modelWrong,
    ...tally(cases, recorded, run),
  };
}

async function callGateway(key: string, c: Case, model = GATEWAY_MODEL): Promise<Recorded> {
  const body = gatewayRequest(c.text, c.corner, model);
  const base = { id: c.id, model, requestSha256: requestSha256(c.text, c.corner, model) };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    const started = performance.now();
    try {
      const response = await fetch(GATEWAY_URL, {
        method: "POST",
        headers: { authorization: key, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      if (response.status === 429 || response.status >= 500) {
        console.error(`${c.id}: HTTP ${response.status}, waiting before a retry`);
        await new Promise((r) => setTimeout(r, 30_000));
        continue;
      }
      const json = (await response.json()) as {
        choices?: { message?: { content?: unknown } }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const content = json.choices?.[0]?.message?.content;
      return {
        ...base,
        status: response.status,
        content: typeof content === "string" ? content : "",
        inputTokens: json.usage?.input_tokens ?? 0,
        outputTokens: json.usage?.output_tokens ?? 0,
        latencyMs: Math.round(performance.now() - started),
        attempts: attempt + 1,
      };
    } catch (error) {
      console.error(`${c.id}: ${error instanceof Error ? error.name : "error"}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return { ...base, status: 0, content: "", inputTokens: 0, outputTokens: 0 };
}

/** The most one attempt can bill, in micro-dollars: a token per byte sent, and the output cap. */
function worstCase(run: Run, c: Case): number {
  const bytes = new TextEncoder().encode(
    JSON.stringify(gatewayRequest(c.text, c.corner, run.model)),
  ).length;
  return costOf(run, bytes, GATEWAY_MAX_OUTPUT_TOKENS);
}

/** A row's bill, with each attempt that gave no answer counted at its worst case. */
export function billOf(run: Run, row: Recorded, worst: number): number {
  const answered = row.status === 200;
  const lost = answered ? (row.attempts ?? 1) - 1 : ATTEMPTS;
  return costOf(run, row.inputTokens, row.outputTokens) + lost * worst;
}

async function record(set: string, reason: string | undefined, run: Run, maxUsd: number) {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw Error("ASSEMBLYAI_API_KEY is not set");
  const path = `${run.dir}${set}.jsonl`;
  const runsPath = `${run.dir}setB-runs.json`;
  const runs: unknown[] = existsSync(runsPath) ? JSON.parse(readFileSync(runsPath, "utf8")) : [];
  if (set === "setB" && runs.length > 0 && !reason) {
    throw Error(
      `Set B was already run ${runs.length} time(s). A rerun must give --reason "...", which /proof shows.`,
    );
  }
  const cases = set === "dev" ? devCases() : setBCases(setBItems());
  // Everything that can fail on disk fails here, before the first paid call.
  mkdirSync(run.dir, { recursive: true });
  const partial = `${path}.partial`;
  writeFileSync(partial, "");
  if (set === "setB") {
    // Counted before the first call, so a run that stops partway still counts as a run.
    const date = new Date().toISOString().slice(0, 10);
    runs.push({
      date,
      model: run.model,
      promptSha256: promptSha256(run.model),
      reason: reason ?? "",
    });
    writeFileSync(runsPath, JSON.stringify(runs, null, 2) + "\n");
  }
  const rows: Recorded[] = [];
  let spent = 0;
  for (const [i, c] of cases.entries()) {
    const worst = worstCase(run, c);
    // Stop before the call that could pass the limit, not after it.
    if (spent + ATTEMPTS * worst > maxUsd * 1e6) {
      throw Error(`${set}: stopped after ${i} calls, $${(spent / 1e6).toFixed(4)} spent at most.`);
    }
    const row = await callGateway(key, c, run.model);
    spent += billOf(run, row, worst);
    rows.push(row);
    // Each answer lands on disk as it arrives, so a stopped run loses nothing it paid for.
    appendFileSync(partial, JSON.stringify(row) + "\n");
    if ((i + 1) % 25 === 0) {
      console.error(
        `${set}: ${i + 1} of ${cases.length}, at most $${(spent / 1e6).toFixed(4)} spent`,
      );
    }
    await new Promise((r) => setTimeout(r, PACE_MS));
  }
  // The recording is replaced only once every call is in.
  renameSync(partial, path);
  console.error(
    `${set}: recorded ${rows.length} answers, ${rows.filter((r) => r.status !== 200).length} failed, at most $${(spent / 1e6).toFixed(4)} spent`,
  );
}

function replay(check: boolean) {
  const outputs: [string, unknown][] = [];
  const items = setBItems();
  for (const run of [LIVE, ...CANDIDATES]) {
    const { dir, model } = run;
    if (existsSync(`${dir}dev.jsonl`)) {
      outputs.push([`${dir}dev-result.json`, devResult(readRecording(`${dir}dev.jsonl`), run)]);
    }
    if (existsSync(`${dir}setB.jsonl`)) {
      const recorded = readRecording(`${dir}setB.jsonl`);
      matchRecording(setBCases(items), recorded, "set B", model);
      const runs = JSON.parse(readFileSync(`${dir}setB-runs.json`, "utf8")) as unknown[];
      outputs.push([`${dir}setB-result.json`, setBResult(items, recorded, runs, run)]);
      if (run !== LIVE && existsSync(`${dir}dev.jsonl`)) {
        const dev = {
          live: devResult(readRecording(`${DIR}dev.jsonl`)),
          candidate: devResult(readRecording(`${dir}dev.jsonl`), run),
        };
        const live = readRecording(`${DIR}setB.jsonl`);
        outputs.push([`${dir}compare.json`, compareModels(items, live, recorded, dev, run)]);
      }
    }
  }
  if (!outputs.length) throw Error(`No recordings in ${DIR}`);
  for (const [path, result] of outputs) {
    if (check) {
      const saved = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
      if (!isDeepStrictEqual(saved, result)) {
        throw Error(`Stale ${path}. Run npm run evals:gateway.`);
      }
    } else {
      writeFileSync(path, JSON.stringify(result, null, 2) + "\n");
    }
    console.error(`${path}: ${JSON.stringify(result)}`);
  }
}

async function main(argv: string[]) {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const model = value("--model") ?? GATEWAY_MODEL;
  const run = [LIVE, ...CANDIDATES].find((r) => r.model === model);
  if (!run) throw Error(`Unknown model ${model}`);
  const smoke = argv.indexOf("--smoke");
  if (smoke >= 0) {
    // A few paid dev calls, printed and not written, to check the request shape.
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) throw Error("ASSEMBLYAI_API_KEY is not set");
    for (const c of devCases().slice(0, Number(argv[smoke + 1]) || 2)) {
      const row = await callGateway(key, c, run.model);
      console.error(c.id, row.status, row.inputTokens, row.outputTokens, row.content);
      console.error("  check:", JSON.stringify(checkOf(row, c)));
      await new Promise((r) => setTimeout(r, PACE_MS));
    }
    return;
  }
  const at = argv.indexOf("--record");
  if (at >= 0) {
    const set = argv[at + 1];
    if (set !== "dev" && set !== "setB") throw Error("--record takes dev or setB");
    const maxUsd = Number(value("--max-usd") ?? (run === LIVE ? Infinity : NaN));
    if (!(maxUsd > 0)) throw Error("A candidate needs --max-usd, the most this run may spend.");
    await record(set, value("--reason"), run, maxUsd);
    return;
  }
  replay(argv.includes("--check"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

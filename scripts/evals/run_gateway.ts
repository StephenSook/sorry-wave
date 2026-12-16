// The model street check (convex/parse/gatewayCheck.ts) on recorded Gateway answers.
// Run from the repo root:
//   npm run evals:gateway                    replay the recordings and write the results
//   npm run evals:gateway -- --check         replay, and fail on a stale recording or result
//   npm run evals:gateway -- --record dev    call the Gateway for the dev set (paid)
//   npm run evals:gateway -- --record setB   call it for set B, once (paid)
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
  callMicroUsd,
  GATEWAY_MODEL,
  GATEWAY_URL,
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

export function requestSha256(text: string, corner: CornerLexicon): string {
  return sha256(JSON.stringify(gatewayRequest(text, corner)));
}

/** Everything in a request except the comment and the streets: the frozen prompt. */
export const PROMPT_SHA256 = requestSha256("", { slug: "", streets: [], landmarks: [] });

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
export function matchRecording(cases: Case[], recorded: Map<string, Recorded>, set: string) {
  if (recorded.size !== cases.length) {
    throw Error(`${set}: ${recorded.size} recorded answers for ${cases.length} comments`);
  }
  for (const c of cases) {
    const row = recorded.get(c.id);
    if (!row) throw Error(`${set}: no recorded answer for ${c.id}`);
    if (row.requestSha256 !== requestSha256(c.text, c.corner)) {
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

function tally(cases: Case[], recorded: Map<string, Recorded>) {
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
  const costMicroUsd = Math.round(callMicroUsd(inputTokens, outputTokens));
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

export function setBResult(items: Item[], recorded: Map<string, Recorded>, runs: unknown[]) {
  const cases = new Map(setBCases(items).map((c) => [c.id, c]));
  const withModel: Reader = (item, corner) => {
    const check = checkOf(recorded.get(item.id), cases.get(item.id)!);
    const drawn = withModelCheck(parseFinal(item.text, corner), check);
    return drawn.drawn
      ? { drawn: true, fromStreet: drawn.fromStreet, movement: drawn.movement }
      : { drawn: false };
  };
  return {
    set: "B",
    model: GATEWAY_MODEL,
    promptSha256: PROMPT_SHA256,
    runs: runs.length,
    grammar: score(items),
    withModel: score(items, withModel),
    disagreement: disagreement(items, withModel),
    ...tally([...cases.values()], recorded),
  };
}

function devResult(recorded: Map<string, Recorded>) {
  const cases = devCases();
  matchRecording(cases, recorded, "dev");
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
    model: GATEWAY_MODEL,
    promptSha256: PROMPT_SHA256,
    n: cases.length,
    grammarMovementRight: grammarRight,
    modelMovementRight: modelRight,
    modelMovementWrong: modelWrong,
    ...tally(cases, recorded),
  };
}

async function callGateway(key: string, c: Case): Promise<Recorded> {
  const body = gatewayRequest(c.text, c.corner);
  const base = { id: c.id, model: GATEWAY_MODEL, requestSha256: requestSha256(c.text, c.corner) };
  for (let attempt = 0; attempt < 3; attempt++) {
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

async function record(set: string, reason: string | undefined) {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw Error("ASSEMBLYAI_API_KEY is not set");
  const path = `${DIR}${set}.jsonl`;
  const runsPath = `${DIR}setB-runs.json`;
  const runs: unknown[] = existsSync(runsPath) ? JSON.parse(readFileSync(runsPath, "utf8")) : [];
  if (set === "setB" && runs.length > 0 && !reason) {
    throw Error(
      `Set B was already run ${runs.length} time(s). A rerun must give --reason "...", which /proof shows.`,
    );
  }
  const cases = set === "dev" ? devCases() : setBCases(setBItems());
  // Everything that can fail on disk fails here, before the first paid call.
  mkdirSync(DIR, { recursive: true });
  const partial = `${path}.partial`;
  writeFileSync(partial, "");
  if (set === "setB") {
    // Counted before the first call, so a run that stops partway still counts as a run.
    const date = new Date().toISOString().slice(0, 10);
    runs.push({ date, model: GATEWAY_MODEL, promptSha256: PROMPT_SHA256, reason: reason ?? "" });
    writeFileSync(runsPath, JSON.stringify(runs, null, 2) + "\n");
  }
  const rows: Recorded[] = [];
  for (const [i, c] of cases.entries()) {
    const row = await callGateway(key, c);
    rows.push(row);
    // Each answer lands on disk as it arrives, so a stopped run loses nothing it paid for.
    appendFileSync(partial, JSON.stringify(row) + "\n");
    if ((i + 1) % 25 === 0) console.error(`${set}: ${i + 1} of ${cases.length}`);
    await new Promise((r) => setTimeout(r, PACE_MS));
  }
  // The recording is replaced only once every call is in.
  renameSync(partial, path);
  console.error(
    `${set}: recorded ${rows.length} answers, ${rows.filter((r) => r.status !== 200).length} failed`,
  );
}

function replay(check: boolean) {
  const outputs: [string, unknown][] = [];
  if (existsSync(`${DIR}dev.jsonl`)) {
    outputs.push([`${DIR}dev-result.json`, devResult(readRecording(`${DIR}dev.jsonl`))]);
  }
  if (existsSync(`${DIR}setB.jsonl`)) {
    const items = setBItems();
    const recorded = readRecording(`${DIR}setB.jsonl`);
    matchRecording(setBCases(items), recorded, "set B");
    const runs = JSON.parse(readFileSync(`${DIR}setB-runs.json`, "utf8")) as unknown[];
    outputs.push([`${DIR}setB-result.json`, setBResult(items, recorded, runs)]);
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
  const smoke = argv.indexOf("--smoke");
  if (smoke >= 0) {
    // A few paid dev calls, printed and not written, to check the request shape.
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) throw Error("ASSEMBLYAI_API_KEY is not set");
    for (const c of devCases().slice(0, Number(argv[smoke + 1]) || 2)) {
      const row = await callGateway(key, c);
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
    const r = argv.indexOf("--reason");
    await record(set, r >= 0 ? argv[r + 1] : undefined);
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

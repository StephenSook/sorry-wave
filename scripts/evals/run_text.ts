// Run from the repo root with npx tsx scripts/evals/run_text.ts [--check] or npm run evals.
// Set B2 is held out: npm run evals -- --b2 --dry prints its score and writes nothing, and
// npm run evals -- --b2 --reason "<why>" records one scoring. --check fails when the grammar
// changed after B2's last recorded scoring.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { parseFinal, type Maneuver } from "../../convex/parse/grammar";
import { lowerSameLength, type CornerLexicon } from "../../convex/parse/lexicon";
import { wilson } from "../../convex/parse/wilson";

const turns = {
  left: "LEFT",
  right: "RIGHT",
  straight: "STRAIGHT",
  uturn: "U_TURN",
} satisfies Record<string, Maneuver>;
export interface Item {
  id: string;
  source: string;
  text: string;
  streets: readonly string[];
  gold:
    | { kind: "none"; why: string }
    | { kind: "movement"; fromLeg: string; movement: keyof typeof turns; mover: string };
}

// The grammar reports a street, not a compass bearing. Use each supplied spelling as
// its own lowercase ID and sole variant. Drop terminal punctuation for word boundaries.
// No map lookup, guessed aliases, landmarks or information from the movement label.
function streetId(name: string) {
  return lowerSameLength(name.trim()).replace(/\.+$/, "");
}
export function buildCorner(slug: string, names: readonly string[]): CornerLexicon {
  const streets = new Map<string, CornerLexicon["streets"][number]>();
  for (const name of names) {
    const id = streetId(name);
    if (id && !streets.has(id)) streets.set(id, { id, name, variants: [id] });
  }
  return { slug, streets: [...streets.values()], landmarks: [] };
}

export function readItems(bytes: Buffer, sha256: string, set = "B"): Item[] {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256)
    throw Error(
      `set ${set} items.jsonl sha256 mismatch: read ${bytes.length} bytes, got ${actual}, expected ${sha256}`,
    );
  return bytes
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
}

/** The files whose words decide what the grammar reads. */
export const GRAMMAR_FILES = [
  "convex/parse/grammar.ts",
  "convex/parse/lexicon.ts",
  "convex/parse/roadUsers.ts",
] as const;

/** sha256 over each grammar file's path and bytes, each prefixed with its length. */
export function grammarSha256(read: (path: string) => Buffer = (path) => readFileSync(path)) {
  const hash = createHash("sha256");
  for (const path of GRAMMAR_FILES) {
    for (const part of [Buffer.from(path), read(path)]) {
      const length = Buffer.alloc(8);
      length.writeBigUInt64BE(BigInt(part.length));
      hash.update(length).update(part);
    }
  }
  return hash.digest("hex");
}

/** What one reader draws for a comment: an arrow from a street, or nothing. */
export type Drawing = { drawn: false } | { drawn: true; fromStreet?: string; movement: Maneuver };
export type Reader = (item: Item, corner: CornerLexicon) => Drawing;

/** The grammar alone, as the site reads a typed comment. */
export const grammarReader: Reader = (item, corner) => {
  const answer = parseFinal(item.text, corner);
  if (answer.kind === "refusal") return { drawn: false };
  return { drawn: true, fromStreet: answer.fromStreet, movement: answer.movement };
};

export type Outcome = "right" | "refused" | "wrong" | "falseDraw" | "clear";

/** One reader's verdict on one comment against its label. */
export function outcome(item: Item, read: Reader = grammarReader): Outcome {
  const { id, streets, gold } = item;
  const answer = read(item, buildCorner(id, streets));
  if (gold.kind === "none") return answer.drawn ? "falseDraw" : "clear";
  if (!answer.drawn) return "refused";
  return answer.fromStreet === streetId(gold.fromLeg) && answer.movement === turns[gold.movement]
    ? "right"
    : "wrong";
}

/**
 * Right, refused and wrong among comments labelled with a movement, and false draws: an
 * arrow drawn on a comment labelled with no movement.
 */
export function score(items: Item[], read: Reader = grammarReader) {
  let n = 0,
    right = 0,
    refusals = 0,
    wrong = 0,
    noneN = 0,
    falseDraws = 0;
  for (const item of items) {
    const o = outcome(item, read);
    if (o === "falseDraw" || o === "clear") {
      noneN++;
      if (o === "falseDraw") falseDraws++;
      continue;
    }
    n++;
    if (o === "refused") refusals++;
    else if (o === "right") right++;
    else wrong++;
  }
  const [lo, hi] = wilson(right, n);
  const [falseLo, falseHi] = wilson(falseDraws, noneN);
  return { n, right, refusals, wrong, lo, hi, noneN, falseDraws, falseLo, falseHi };
}

function parseVersion(): number {
  // Importing accounts loads the Convex-only wasm module. Read its numeric export directly.
  const version = readFileSync("convex/accounts.ts", "utf8").match(
    /^export const PARSE_VERSION = (\d+);$/m,
  );
  if (!version) throw Error("Cannot read PARSE_VERSION from convex/accounts.ts");
  return Number(version[1]);
}

/** Score one pinned set with the grammar as it is now. */
function measure(set: "B" | "B2") {
  const dir = `data/evals/set${set}/`;
  const manifest = JSON.parse(readFileSync(dir + "manifest.json", "utf8"));
  const items = readItems(readFileSync(dir + "items.jsonl"), manifest.sha256, set);
  const metrics = score(items);
  if (
    !metrics.n ||
    metrics.n !== manifest.counts.movement ||
    metrics.noneN !== manifest.counts.none
  )
    throw Error(`set ${set}: label counts disagree or no movements in ${items.length} comments`);
  console.error(
    `set ${set}: scanned ${items.length} comments, ${metrics.n} movements, ${metrics.refusals} refusals, ${metrics.wrong} wrong answers`,
  );
  return {
    dir,
    result: {
      set,
      sampleSize: items.length,
      ...metrics,
      confidence: 95,
      sha256: manifest.sha256 as string,
      parseVersion: parseVersion(),
      labelStatus: manifest.labelStatus as string,
    },
  };
}

function isDate(date: unknown, today: string): date is string {
  return (
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date <= today &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}

const today = () => new Date().toISOString().slice(0, 10);

function runSetB(check: boolean) {
  const { dir, result } = measure("B");
  const path = dir + "result.json";
  if (check) {
    const saved = JSON.parse(readFileSync(path, "utf8"));
    // Keep the date of measurement across later CI runs.
    const date = saved.date;
    if (!isDate(date, today()) || !isDeepStrictEqual(saved, { ...result, date })) {
      throw Error(
        `Stale ${path} after scoring ${result.n} of ${result.sampleSize} comments. Run npm run evals.`,
      );
    }
  } else {
    writeFileSync(path, JSON.stringify({ ...result, date: today() }, null, 2) + "\n");
  }
  console.log(result.set, result.n, result.right, result.lo, result.hi, result.sha256);
}

const B2_RESULT = "data/evals/setB2/result.json";
const RESCORE = 'npm run evals -- --b2 --reason "<why>"';

/** The grammar at a commit, hashed like grammarSha256, from git. */
function grammarSha256At(commit: string) {
  return grammarSha256((path) => execFileSync("git", ["show", `${commit}:${path}`]));
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** Score held-out set B2: print only (--dry), or record one scoring with its reason. */
function runB2(argv: string[]) {
  const { result } = measure("B2");
  const now = { ...result, grammarSha256: grammarSha256() };
  if (argv.includes("--dry")) {
    console.log(JSON.stringify(now, null, 2));
    return;
  }
  const reason = argValue(argv, "--reason")?.trim();
  if (!reason) throw Error(`Set B2 is held out. Say why you score it: ${RESCORE}`);
  let saved: { runs?: unknown[]; before?: unknown } = {};
  try {
    saved = JSON.parse(readFileSync(B2_RESULT, "utf8"));
  } catch {
    // First scoring.
  }
  let before = saved.before;
  const beforeFile = argValue(argv, "--before");
  if (beforeFile) {
    if (saved.before) throw Error(`${B2_RESULT} already has a before-tuning score.`);
    const commit = argValue(argv, "--before-commit") ?? "";
    if (!/^[0-9a-f]{40}$/.test(commit)) throw Error("--before needs --before-commit <full sha>.");
    const dry = JSON.parse(readFileSync(beforeFile, "utf8"));
    if (dry.set !== "B2" || dry.grammarSha256 !== grammarSha256At(commit)) {
      throw Error(`${beforeFile} is not a set B2 score of the grammar at ${commit}.`);
    }
    before = { ...dry, commit, date: today() };
  }
  if (!before) throw Error("The first set B2 scoring needs --before and --before-commit.");
  const runs = [
    ...(saved.runs ?? []),
    {
      date: today(),
      reason,
      parseVersion: now.parseVersion,
      grammarSha256: now.grammarSha256,
      right: now.right,
      n: now.n,
      falseDraws: now.falseDraws,
      noneN: now.noneN,
    },
  ];
  writeFileSync(B2_RESULT, JSON.stringify({ ...now, date: today(), before, runs }, null, 2) + "\n");
  console.log(now.set, now.n, now.right, now.lo, now.hi, `run ${runs.length}`);
}

/** Fail when the grammar or the saved numbers moved since B2's last recorded scoring. */
function checkB2() {
  const saved = JSON.parse(readFileSync(B2_RESULT, "utf8"));
  const { result } = measure("B2");
  const grammar = grammarSha256();
  const runs = Array.isArray(saved.runs) ? saved.runs : [];
  const last = runs[runs.length - 1];
  if (!last || last.grammarSha256 !== grammar || saved.grammarSha256 !== grammar) {
    throw Error(
      `The grammar changed after set B2 was last scored (${runs.length} scorings). Rescore it only on purpose: ${RESCORE}`,
    );
  }
  const { date, before } = saved;
  const rest = { ...saved };
  delete rest.date;
  delete rest.before;
  delete rest.runs;
  if (
    !isDate(date, today()) ||
    !isDeepStrictEqual(rest, { ...result, grammarSha256: grammar }) ||
    last.right !== result.right ||
    last.n !== result.n ||
    typeof before?.commit !== "string" ||
    before.set !== "B2"
  ) {
    throw Error(`Stale ${B2_RESULT} after scoring ${result.n} of ${result.sampleSize} comments.`);
  }
}

function main(argv: string[]) {
  if (argv.includes("--b2")) return runB2(argv);
  const check = argv.includes("--check");
  runSetB(check);
  if (check) checkB2();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

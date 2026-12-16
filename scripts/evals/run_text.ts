// Run from the repo root with npx tsx scripts/evals/run_text.ts [--check] or npm run evals.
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

export function readItems(bytes: Buffer, sha256: string): Item[] {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256)
    throw Error(
      `set B items.jsonl sha256 mismatch: read ${bytes.length} bytes, got ${actual}, expected ${sha256}`,
    );
  return bytes
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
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

function main(check: boolean) {
  const dir = "data/evals/setB/";
  const manifest = JSON.parse(readFileSync(dir + "manifest.json", "utf8"));
  const items = readItems(readFileSync(dir + "items.jsonl"), manifest.sha256);
  const metrics = score(items);
  if (
    !metrics.n ||
    metrics.n !== manifest.counts.movement ||
    metrics.noneN !== manifest.counts.none
  )
    throw Error(`set B: label counts disagree or no movements in ${items.length} comments`);
  // Importing accounts loads the Convex-only wasm module. Read its numeric export directly.
  const version = readFileSync("convex/accounts.ts", "utf8").match(
    /^export const PARSE_VERSION = (\d+);$/m,
  );
  if (!version) throw Error("Cannot read PARSE_VERSION from convex/accounts.ts");
  const result = {
    set: "B",
    sampleSize: items.length,
    ...metrics,
    confidence: 95,
    sha256: manifest.sha256,
    parseVersion: Number(version[1]),
    labelStatus: manifest.labelStatus,
  };
  const path = dir + "result.json";
  const today = new Date().toISOString().slice(0, 10);
  console.error(
    `set B: scanned ${items.length} comments, ${result.n} movements, ${result.refusals} refusals, ${result.wrong} wrong answers`,
  );
  if (check) {
    const saved = JSON.parse(readFileSync(path, "utf8"));
    // Keep the date of measurement across later CI runs.
    const date = saved.date;
    if (
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date > today ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !isDeepStrictEqual(saved, { ...result, date })
    ) {
      throw Error(
        `Stale ${path} after scoring ${result.n} of ${items.length} comments. Run npm run evals.`,
      );
    }
  } else {
    writeFileSync(path, JSON.stringify({ ...result, date: today }, null, 2) + "\n");
  }
  console.log(result.set, result.n, result.right, result.lo, result.hi, result.sha256);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.includes("--check"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { findStreets } from "../../convex/parse/lexicon";
import {
  buildCorner,
  GRAMMAR_FILES,
  grammarSha256,
  readItems,
  score,
  type Item,
} from "../../scripts/evals/run_text";

// Test data only. These streets and sentences are not in the evaluation set.
const testRow = {
  id: "test:1",
  source: "test",
  text: "I turned left from Pine St onto Oak Ave.",
  streets: ["Pine St", "Oak Ave"],
  gold: { kind: "movement", fromLeg: "Pine St", movement: "left", mover: "driver" },
} as const satisfies Item;

it("recognizes supplied streets but rejects lookalikes and unlisted names", () => {
  const corner = buildCorner("test", ["Pine St", "Oak Ave", "7th", "N. Park", "PINE ST"]);
  expect(corner.streets).toHaveLength(4);
  expect(findStreets("PINE St to Oak Ave by 7th and N. Park", corner).map((s) => s.name)).toEqual([
    "Pine St",
    "Oak Ave",
    "7th",
    "N. Park",
  ]);
  expect(findStreets("Alpine St, Oaken Ave, 17th, Nx Park and Elm Rd", corner)).toEqual([]);
});
it("drops the score for a planted wrong movement or approach", () => {
  const gold = testRow.gold;
  expect(score([testRow])).toMatchObject({ right: 1, n: 1 });
  for (const change of [{ movement: "right" } as const, { fromLeg: "Oak Ave" }]) {
    expect(score([{ ...testRow, gold: { ...gold, ...change } }])).toMatchObject({
      right: 0,
      wrong: 1,
      refusals: 0,
      n: 1,
    });
  }
});
it("counts refusals and missing approaches as misses and excludes none", () => {
  expect(
    score([
      testRow,
      { ...testRow, text: "A bicycle." },
      { ...testRow, text: "I turned left." },
      { ...testRow, gold: { kind: "none", why: "Test data" } },
    ]),
  ).toMatchObject({ right: 1, refusals: 1, wrong: 1, n: 3 });
});
it("counts an arrow drawn on a comment labelled with no movement as a false draw", () => {
  const none = { kind: "none", why: "Test data" } as const;
  expect(
    score([
      { ...testRow, gold: none },
      { ...testRow, text: "A bicycle.", gold: none },
    ]),
  ).toMatchObject({ noneN: 2, falseDraws: 1, n: 0 });
});
it("rejects even one changed byte before scoring", () => {
  const bytes = readFileSync("data/evals/setB/items.jsonl");
  const { sha256 } = JSON.parse(readFileSync("data/evals/setB/manifest.json", "utf8"));
  expect(readItems(bytes, sha256)).toHaveLength(300);
  bytes[bytes.length - 1] = 32;
  expect(() => readItems(bytes, sha256)).toThrow(/sha256/);
});

it("hashes every file that decides what the grammar reads, each with its length", () => {
  // The grammar imports the lexicon and the road users, they import only the lexicon, and the
  // lexicon nothing, so the hash covers all three.
  const imports = (path: string) =>
    [...readFileSync(path, "utf8").matchAll(/^\s*} from "([^"]+)";|^import .* from "([^"]+)";/gm)]
      .map((m) => m[1] ?? m[2])
      .filter((from) => !from.startsWith("node:"));
  expect(imports("convex/parse/grammar.ts")).toEqual(["./lexicon", "./roadUsers"]);
  expect(imports("convex/parse/roadUsers.ts")).toEqual(["./lexicon"]);
  expect(imports("convex/parse/lexicon.ts")).toEqual([]);
  expect(GRAMMAR_FILES).toEqual([
    "convex/parse/grammar.ts",
    "convex/parse/lexicon.ts",
    "convex/parse/roadUsers.ts",
  ]);
  // Test data only: moving a byte from one file to the next changes the hash.
  const one: Record<string, Buffer> = {
    "convex/parse/grammar.ts": Buffer.from("ab"),
    "convex/parse/lexicon.ts": Buffer.from("c"),
    "convex/parse/roadUsers.ts": Buffer.from("d"),
  };
  const moved: Record<string, Buffer> = {
    "convex/parse/grammar.ts": Buffer.from("a"),
    "convex/parse/lexicon.ts": Buffer.from("bc"),
    "convex/parse/roadUsers.ts": Buffer.from("d"),
  };
  expect(grammarSha256((path) => one[path])).not.toBe(grammarSha256((path) => moved[path]));
  expect(grammarSha256((path) => one[path])).toBe(grammarSha256((path) => one[path]));
});

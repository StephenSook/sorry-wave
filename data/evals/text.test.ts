import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { findStreets } from "../../convex/parse/lexicon";
import { buildCorner, readItems, score, type Item } from "../../scripts/evals/run_text";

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

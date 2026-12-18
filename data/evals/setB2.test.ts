import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { grammarSha256 } from "../../scripts/evals/run_text";

/** The final B2 labels, pinned when they were settled and before any parser scored them. */
const PINNED_ITEMS = "0519f1eca7113ba99afd780386fb4032906a01a75aa85e873667ed626d53ed4b";

const jsonl = (path: string) =>
  readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

// Set B2 is held out: drawn and pinned before any parser change made while looking at set B.
it("pins the held-out draw, taken by set B's own rule from the comments set B left", () => {
  const bytes = readFileSync("data/evals/setB2/draw.jsonl");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    "e946f750c8d058455a106f315613b0380addba40cc6517e4039270e43d2086ad",
  );
  const rows = jsonl("data/evals/setB2/draw.jsonl");
  expect(rows).toHaveLength(300);
  expect(new Set(rows.map((r) => r.id)).size).toBe(300);
  expect(rows.filter((r) => r.source === "dc")).toHaveLength(200);
  expect(rows.filter((r) => r.source === "bos")).toHaveLength(100);
  const setB = new Set(jsonl("data/evals/setB/items.jsonl").map((r) => r.id));
  for (const row of rows) {
    expect(Object.keys(row)).toEqual(["id", "source", "text"]);
    expect(row.id.startsWith(row.source + ":")).toBe(true);
    expect(setB.has(row.id)).toBe(false);
    expect(row.text.trim()).toBeTruthy();
    expect(row.text).not.toMatch(/[\u2013\u2014@]|\d{3}[ .-]\d{3}[ .-]\d{4}/);
  }
});

type Gold =
  | { kind: "none"; why: string }
  | { kind: "movement"; fromLeg: string; movement: string; mover: string };
interface Label {
  id: string;
  streets: string[];
  gold: Gold;
}
const root = "data/evals/setB2/";
const isMove = (g: Gold) => g.kind === "movement";
/** The passes disagree on movement or none, or on the turn or the street of a movement. */
const disagree = (a: Gold, b: Gold) =>
  isMove(a) !== isMove(b) ||
  (a.kind === "movement" &&
    b.kind === "movement" &&
    (a.movement !== b.movement || a.fromLeg !== b.fromLeg));

it("pins the final labels and accounts for every drawn comment", () => {
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const bytes = readFileSync(root + "items.jsonl");
  const digest = createHash("sha256").update(bytes).digest("hex");
  expect(digest).toBe(manifest.sha256);
  expect(digest).toBe(PINNED_ITEMS);
  const items = jsonl(root + "items.jsonl");
  const draw = jsonl(root + "draw.jsonl");
  expect(items.map((r) => [r.id, r.source, r.text])).toEqual(
    draw.map((r) => [r.id, r.source, r.text]),
  );
  for (const row of items) {
    for (const name of row.streets) expect(row.text).toContain(name);
    expect(new Set(row.streets).size).toBe(row.streets.length);
    if (row.gold.kind === "movement") {
      expect(row.streets).toContain(row.gold.fromLeg);
      expect(["left", "right", "straight", "uturn"]).toContain(row.gold.movement);
      expect(row.gold.mover).toBeTruthy();
    } else {
      expect(row.gold.kind).toBe("none");
      expect(row.gold.why).toBeTruthy();
    }
  }
  for (const kind of ["movement", "none"])
    expect(items.filter((r) => r.gold.kind === kind)).toHaveLength(manifest.counts[kind]);
});

it("builds the final labels from two blind passes and a blind third read of every disagreement", () => {
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const final: Label[] = jsonl(root + "items.jsonl");
  const first: Label[] = jsonl(root + "labels-pass1.jsonl");
  const second: Label[] = jsonl(root + "labels-pass2.jsonl");
  const third = JSON.parse(readFileSync(root + "adjudication.json", "utf8")).decisions as Record<
    string,
    { streets: string[]; gold: Gold; reason: string }
  >;
  expect(first.map((r) => r.id)).toEqual(final.map((r) => r.id));
  expect(second.map((r) => r.id)).toEqual(final.map((r) => r.id));
  const n = final.length;
  const agreed = first.filter((r, i) => isMove(r.gold) === isMove(second[i].gold)).length;
  const p1 = first.filter((r) => isMove(r.gold)).length / n;
  const p2 = second.filter((r) => isMove(r.gold)).length / n;
  const chance = p1 * p2 + (1 - p1) * (1 - p2);
  const kappa = (agreed / n - chance) / (1 - chance);
  expect({ agreed, of: n }).toEqual({
    agreed: manifest.passes.agreement.kind,
    of: manifest.passes.agreement.of,
  });
  expect(kappa.toFixed(3)).toBe(manifest.passes.agreement.kappa.toFixed(3));
  const disputed = first.filter((r, i) => disagree(r.gold, second[i].gold)).map((r) => r.id);
  expect(disputed.sort()).toEqual(Object.keys(third).sort());
  expect(disputed).toHaveLength(manifest.passes.adjudicated);
  // The label line on /proof says where the disputes came from, so its counts must add up.
  const split = first.filter((r, i) => isMove(r.gold) !== isMove(second[i].gold)).length;
  const turn = first.filter((r, i) => {
    const [a, b] = [r.gold, second[i].gold];
    return a.kind === "movement" && b.kind === "movement" && a.movement !== b.movement;
  }).length;
  expect(split + turn).toBe(disputed.length);
  expect(manifest.labelStatus).toContain(
    `split on movement or none for ${split} of ${n} comments and picked a different turn for ${turn} more; a third Claude read settled those ${disputed.length}`,
  );
  for (const [i, row] of final.entries()) {
    const decision = third[row.id];
    const source = decision ?? first[i];
    expect({ streets: row.streets, gold: row.gold }).toEqual({
      streets: source.streets,
      gold: source.gold,
    });
    if (decision) expect(decision.reason.trim()).toBeTruthy();
  }
});

it("was scored with the grammar as it is now, and once before the tuning", () => {
  const saved = JSON.parse(readFileSync(root + "result.json", "utf8"));
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const now = grammarSha256();
  // A grammar change fails here until set B2 is rescored on purpose, with a reason.
  expect(saved.grammarSha256).toBe(now);
  expect(saved.runs.at(-1).grammarSha256).toBe(now);
  expect(saved.sha256).toBe(manifest.sha256);
  expect(saved.before).toMatchObject({
    set: "B2",
    sha256: manifest.sha256,
    parseVersion: 2,
    commit: "673a903da8210f5888fcb34f4fbfaa49107403d3",
  });
  expect(saved.before.grammarSha256).not.toBe(now);
  for (const run of saved.runs) expect(run.reason).toBeTruthy();
});

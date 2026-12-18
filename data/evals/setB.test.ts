import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("pins the final labels and accounts for every sampled comment", () => {
  const root = "data/evals/setB/";
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const bytes = readFileSync(root + "items.jsonl");
  const digest = createHash("sha256").update(bytes).digest("hex");
  expect(digest).toBe("5f62dc9a11c20f37b0645cc1e01ecbdcd7fb2f7484c3baaf3578f01c57c2c7ea");
  expect(manifest.sha256).toBe(digest);
  const rows = bytes
    .toString()
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(new Set(rows.map((r) => r.id)).size).toBe(300);
  expect(rows).toHaveLength(300);
  for (const [source, n] of [
    ["dc", 200],
    ["bos", 100],
  ] as const) {
    expect(rows.filter((r) => r.source === source)).toHaveLength(n);
    expect(manifest.sources[source].sampleSize).toBe(n);
  }
  for (const row of rows) {
    expect(row.id.startsWith(row.source + ":")).toBe(true);
    expect(row.text.trim()).toBeTruthy();
    for (const name of row.streets) expect(row.text).toContain(name);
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
    expect(rows.filter((r) => r.gold.kind === kind)).toHaveLength(manifest.counts[kind]);
  console.log("set B: verified", rows.length, "comments and labels", digest);
});

type Gold =
  | { kind: "none"; why: string }
  | { kind: "movement"; fromLeg: string; movement: string; mover: string };
const readLabels = (file: string): { id: string; gold: Gold }[] =>
  readFileSync("data/evals/setB/" + file, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

it("builds the final labels from two blind passes and a written third read", () => {
  const root = "data/evals/setB/";
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const final = readLabels("items.jsonl");
  const first = readLabels("labels-pass1.jsonl");
  const second = readLabels("labels-pass2.jsonl");
  const third = JSON.parse(readFileSync(root + "adjudication.json", "utf8")).decisions as Record<
    string,
    { gold: Gold; reason: string }
  >;
  expect(first.map((r) => r.id)).toEqual(final.map((r) => r.id));
  expect(second.map((r) => r.id)).toEqual(final.map((r) => r.id));
  const n = final.length;
  const isMove = (g: Gold) => g.kind === "movement";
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
  const disputed = final.filter((_, i) => isMove(first[i].gold) !== isMove(second[i].gold));
  expect(disputed.map((r) => r.id).sort()).toEqual(Object.keys(third).sort());
  expect(disputed).toHaveLength(manifest.passes.adjudicated);
  for (const [i, row] of final.entries()) {
    const decision = third[row.id];
    if (decision) {
      expect(row.gold).toEqual(decision.gold);
      expect(decision.reason.trim()).toBeTruthy();
    } else {
      expect(row.gold).toEqual(first[i].gold);
      // Where both passes chose a movement, they named the same turn.
      if (isMove(row.gold))
        expect(second[i].gold).toMatchObject({
          movement: (row.gold as { movement: string }).movement,
        });
    }
  }
});

it("keeps set B's score from before the grammar was tuned on it", () => {
  const root = "data/evals/setB/";
  const before = JSON.parse(readFileSync(root + "before-tuning.json", "utf8"));
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const now = JSON.parse(readFileSync(root + "result.json", "utf8"));
  // Measured by npm run evals -- --check at 673a903, the last commit before the tuning.
  expect(before).toMatchObject({
    set: "B",
    sha256: manifest.sha256,
    parseVersion: 2,
    n: manifest.counts.movement,
    right: 7,
    refusals: 16,
    wrong: 8,
    noneN: manifest.counts.none,
    falseDraws: 29,
    date: "2026-12-17",
  });
  expect(before.right + before.refusals + before.wrong).toBe(before.n);
  expect(now.parseVersion).toBeGreaterThan(before.parseVersion);
});

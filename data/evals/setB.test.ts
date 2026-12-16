import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("pins the first pass and accounts for every sampled comment", () => {
  const root = "data/evals/setB/";
  const manifest = JSON.parse(readFileSync(root + "manifest.json", "utf8"));
  const bytes = readFileSync(root + "items.jsonl");
  const digest = createHash("sha256").update(bytes).digest("hex");
  expect(digest).toBe("6dd5cb292113f9cf6e1e50c5e16921dc5a4f78ec9a626937907d4c3f0114229b");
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

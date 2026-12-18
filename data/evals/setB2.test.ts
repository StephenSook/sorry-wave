import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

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

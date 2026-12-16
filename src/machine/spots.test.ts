import { expect, it } from "vitest";
import type { Glyph } from "./glyphs";
import { spotMembers, STACK_MERGE_M } from "./scene";

// Synthetic test data in local metres.
const at = (x: number, y: number, n: number, tag: string): Glyph[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${tag}${i}`,
    x,
    y,
    z: i,
    occurredAt: 0,
    kind: "dot",
  }));

it("merges nearby exact positions into one spot, like the 2D drawing", () => {
  const rows = [...at(0, 0, 30, "a"), ...at(0.4, 0.3, 20, "b"), ...at(-0.5, 0.2, 5, "c")];
  const spots = spotMembers(rows, STACK_MERGE_M);
  expect(new Set(spots.values()).size).toBe(1);
  expect(spots.get(rows[0])!.length).toBe(55);
});

it("keeps a far position as its own spot, and the counts add up to every record", () => {
  const rows = [...at(0, 0, 50, "a"), ...at(STACK_MERGE_M + 3, 0, 7, "b")];
  const spots = [...new Set(spotMembers(rows, STACK_MERGE_M).values())];
  expect(spots.map((s) => s.length).sort((a, b) => b - a)).toEqual([50, 7]);
});

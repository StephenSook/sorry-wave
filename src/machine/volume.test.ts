import { expect, it } from "vitest";
import { HEIGHT } from "./glyphs";
import { blurGrid, densityGrid } from "./volume";

const size = { nx: 8, ny: 6, nz: 4 };
const dot = { kind: "dot" as const, x: -15, y: 5, z: HEIGHT * 0.375 };
const cluster = [dot, dot, dot];

it("places a cluster in x-fastest order and blurs one voxel along each axis", () => {
  const grid = densityGrid(cluster, 40, size)!;
  const peak = 2 + 8 * (3 + 6 * 1);
  expect(grid[peak]).toBe(255);
  for (const stride of [1, 8, 48]) {
    // Three records: the center holds 3 lone-record units after the blur, a neighbor 1.5.
    expect(grid[peak + stride]).toBe(Math.round((255 * Math.log1p(1.5)) / Math.log1p(3)));
    expect(grid[peak + 2 * stride]).toBe(0);
  }
  expect(grid[peak - 1 - 8 - 48]).toBeGreaterThan(0);
});

it("drops out-of-box points without adding density to any face", () => {
  const extra = [{ x: -41 }, { x: 41 }, { y: -41 }, { y: 41 }, { z: -1 }, { z: HEIGHT + 1 }];
  const rows = [...cluster, ...extra.map((p) => ({ ...dot, ...p }))];
  expect(densityGrid(rows, 40, size)).toEqual(densityGrid(cluster, 40, size));
});

it("counts arrows like dots, since both are crash records", () => {
  const arrows = cluster.map((g) => ({ ...g, kind: "arrow" as const }));
  expect(densityGrid(arrows, 40, size)).toEqual(densityGrid(cluster, 40, size));
});

it("keeps a lone record visible beside a large pile on a log scale", () => {
  const pile = Array.from({ length: 100 }, () => dot);
  // An interior voxel, two away from the pile, so no face keeps extra weight.
  const lone = { ...dot, x: 15, y: -15, z: HEIGHT * 0.625 };
  const grid = densityGrid([...pile, lone], 40, size)!;
  // A lone record's center voxel reads log(2) against log(101) for the pile's center.
  expect(grid[2 + 8 * (3 + 6 * 1)]).toBe(255);
  expect(grid[5 + 8 * (1 + 6 * 2)]).toBe(Math.round((255 * Math.log(2)) / Math.log(101)));
});

it("includes both ends of the box and normalizes the default byte grid to 255", () => {
  const grid = densityGrid(
    [dot, { ...dot, x: -40, y: -40, z: 0 }, { ...dot, x: 40, y: 40, z: HEIGHT }],
    40,
  )!;
  expect(grid).toBeInstanceOf(Uint8Array);
  expect(grid).toHaveLength(32 * 32 * 48);
  expect(grid[0]).toBe(255);
  expect(grid.at(-1)).toBe(255);
  expect(Math.max(...grid)).toBe(255);
});

it("preserves mass at corners, edges and interior before normalization", () => {
  const bins = new Float32Array(8 * 6 * 4);
  for (const i of [0, 3, 59, 64, bins.length - 1]) bins[i] = 1;
  const blurred = blurGrid(bins, size);
  expect(blurred[1]).toBeGreaterThan(0);
  expect(blurred.reduce((sum, n) => sum + n, 0)).toBeCloseTo(5, 6);
});

it("draws only records on or before the date, on the scale every record sets", () => {
  // Three later records at another spot, above the cut. The blur must not carry them below it.
  const late = cluster.map((g) => ({ ...g, x: 15, y: -15, z: HEIGHT * 0.625 }));
  const rows = [...cluster, ...late];
  const cut = HEIGHT * 0.5;
  const through = densityGrid(rows, 40, size, cut)!;
  const all = densityGrid(rows, 40, size)!;
  const lateVoxel = 5 + 8 * (1 + 6 * 2);
  const belowLate = lateVoxel - 48;
  expect(all[belowLate]).toBeGreaterThan(0);
  expect(through[belowLate]).toBe(0);
  expect(through[lateVoxel]).toBe(0);
  // The earlier cluster keeps its value: the scale does not jump as the date moves.
  const early = 2 + 8 * (3 + 6 * 1);
  expect(through[early]).toBe(all[early]);
  expect(through[early]).toBe(255);
  // Before every record, nothing is drawn, though the corner still has enough records.
  expect(densityGrid(rows, 40, size, -1)!.every((v) => v === 0)).toBe(true);
  // The record on the cut itself counts, as the readout counts a record on the last day.
  expect(densityGrid(rows, 40, size, HEIGHT * 0.375)![early]).toBe(255);
});

it("requires three records inside the box", () => {
  expect(densityGrid([], 40)).toBeNull();
  expect(densityGrid([dot, dot, { ...dot, x: 41 }], 40)).toBeNull();
  expect(densityGrid([dot, dot, { ...dot, kind: "arrow" }], 40)).not.toBeNull();
});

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
    expect(grid[peak + stride]).toBe(128);
    expect(grid[peak + 2 * stride]).toBe(0);
  }
  expect(grid[peak - 1 - 8 - 48]).toBeGreaterThan(0);
});

it("drops out-of-box points and arrows without adding density to any face", () => {
  const extra = [{ x: -41 }, { x: 41 }, { y: -41 }, { y: 41 }, { z: -1 }, { z: HEIGHT + 1 }];
  const rows = [...cluster, ...extra.map((p) => ({ ...dot, ...p }))];
  expect(densityGrid([...rows, { ...dot, kind: "arrow", x: 39 }], 40, size)).toEqual(
    densityGrid(cluster, 40, size),
  );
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

it("requires three dots inside the box", () => {
  expect(densityGrid([], 40)).toBeNull();
  expect(densityGrid([dot, dot, { ...dot, kind: "arrow" }, { ...dot, x: 41 }], 40)).toBeNull();
});

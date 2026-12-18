import { HEIGHT, type Glyph } from "./glyphs";

export const VOLUME_SIZE = { nx: 32, ny: 32, nz: 48 };
type Size = typeof VOLUME_SIZE;
// Dots and arrows are both crash records; an arrow is one whose movement is known.
type RecordPoint = Pick<Glyph, "kind" | "x" | "y" | "z">;

// One [1, 2, 1] / 4 pass per axis. At a face, keep the missing neighbor's
// quarter in the outermost bin, so no mass escapes or crosses a row boundary.
export function blurGrid(bins: Float32Array, { nx, ny, nz }: Size) {
  let stride = 1;
  for (const length of [nx, ny, nz]) {
    const next = new Float32Array(bins.length);
    for (let i = 0; i < bins.length; i++) {
      const at = Math.floor(i / stride) % length;
      const left = at === 0 ? i : i - stride;
      const right = at === length - 1 ? i : i + stride;
      next[i] = (bins[left] + 2 * bins[i] + bins[right]) / 4;
    }
    bins = next;
    stride *= length;
  }
  return bins;
}

// After the blur a lone record keeps 1/8 of its weight in its own voxel. Scale by 8 so
// one record reads as 1, then use a log scale: one pile of hundreds at a spot must not
// flatten every smaller cluster to nothing.
const level = (value: number) => Math.log1p(8 * value);

/**
 * Density for a date: `through(cut)` bins and blurs only the records at or below the date
 * plane `cut`, so a later record never adds haze below it. Every date shares one scale, set
 * by all records, so the haze does not brighten as the date moves back. Null with fewer
 * than three records inside the box.
 */
export function densityScale(rows: readonly RecordPoint[], radius: number, size = VOLUME_SIZE) {
  const dots = rows.filter(
    ({ kind, x, y, z }) =>
      (kind === "dot" || kind === "arrow") &&
      Math.abs(x) <= radius &&
      Math.abs(y) <= radius &&
      z >= 0 &&
      z <= HEIGHT,
  );
  if (dots.length < 3) return null;

  const { nx, ny, nz } = size;
  // The positive face belongs to the last voxel. Outside points were already rejected.
  const bin = (fraction: number, n: number) => Math.min(n - 1, Math.floor(fraction * n));
  const grid = (points: readonly RecordPoint[]) => {
    const bins = new Float32Array(nx * ny * nz);
    for (const { x, y, z } of points) {
      const ix = bin((x + radius) / (2 * radius), nx);
      const iy = bin((y + radius) / (2 * radius), ny);
      const iz = bin(z / HEIGHT, nz);
      bins[ix + nx * (iy + ny * iz)]++;
    }
    return blurGrid(bins, size);
  };
  const all = grid(dots);
  let peak = 0;
  for (const value of all) peak = Math.max(peak, level(value));
  const last = dots.reduce((top, d) => Math.max(top, d.z), 0);
  return function through(cut = Infinity) {
    const blurred = cut >= last ? all : grid(dots.filter((d) => d.z <= cut));
    return Uint8Array.from(blurred, (value) => Math.round((255 * level(value)) / peak));
  };
}

export function densityGrid(
  rows: readonly RecordPoint[],
  radius: number,
  size = VOLUME_SIZE,
  cut = Infinity,
) {
  return densityScale(rows, radius, size)?.(cut) ?? null;
}

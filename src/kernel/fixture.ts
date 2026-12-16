// SYNTHETIC GEOMETRY FIXTURE. Not crash data and not from any data source: deterministic
// pseudo-random points and movements, used only to check that the browser and the Convex
// runs of the kernel give the same answers as each other and as a plain TypeScript count.
// The baked judge-door fixture replaces it for the real parity check once the data bake
// lands.

import type { KernelRecord, SorryKernel } from "./api";

/** Outward leg bearings of the known-answer corner in the kernel tests (two skewed streets). */
export const FIXTURE_LEGS: readonly number[] = [118, 295, 149, 334];
export const FIXTURE_SEED = 20_261_215;
export const FIXTURE_SIZE = 240;
/** Every fixture point is at most this far from the corner centre, in metres. */
export const FIXTURE_RADIUS_M = 38;

const LEG_CHOICES = [-1, 0, 1, 2, 3];
/** 7 stands for a record that is not one of the four turn classes. */
const TURN_CHOICES = [0, 1, 2, 3, 7];

/** mulberry32: a small, well-known 32-bit PRNG, so the fixture is the same everywhere. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The fixture records. Coordinates are rounded to f32, the precision the kernel stores. */
export function fixtureRecords(): KernelRecord[] {
  const next = mulberry32(FIXTURE_SEED);
  const pick = (choices: readonly number[]) => choices[Math.floor(next() * choices.length)];
  const records: KernelRecord[] = [];
  for (let i = 0; i < FIXTURE_SIZE; i++) {
    // Uniform in the disk: radius from the square root, angle uniform.
    const r = FIXTURE_RADIUS_M * Math.sqrt(next());
    const theta = 2 * Math.PI * next();
    records.push({
      x: Math.fround(r * Math.sin(theta)),
      y: Math.fround(r * Math.cos(theta)),
      fromLeg: pick(LEG_CHOICES),
      turn: pick(TURN_CHOICES),
      flags: Math.floor(next() * 65_536),
    });
  }
  return records;
}

/** Every movement key the fixture corner can form: legs 0 to 3 times the four turns. */
export function fixtureKeys(): number[] {
  const keys: number[] = [];
  for (let leg = 0; leg < FIXTURE_LEGS.length; leg++) {
    for (let turn = 0; turn < 4; turn++) keys.push((leg << 8) | turn);
  }
  return keys;
}

export interface FixtureRun {
  records: number;
  /** `countSameMovement` for each of `fixtureKeys()`, in order. */
  countsByKey: number[];
  /** How many records `withinRadius(0, 0, 40)` keeps. */
  withinRadius40: number;
}

/** Loads the fixture into a kernel and asks it the parity questions. */
export function runFixture(kernel: SorryKernel): FixtureRun {
  const records = fixtureRecords();
  if (kernel.loadLegs(FIXTURE_LEGS) !== FIXTURE_LEGS.length) {
    throw new Error("kernel refused the fixture legs");
  }
  if (kernel.loadRecords(records) !== records.length) {
    throw new Error("kernel refused the fixture records");
  }
  return {
    records: records.length,
    countsByKey: fixtureKeys().map((key) => kernel.countSameMovement(key)),
    withinRadius40: kernel.withinRadius(0, 0, 40).length,
  };
}

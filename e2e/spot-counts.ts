import { readFileSync } from "node:fs";
import {
  ALWAYS_SHOWN_COUNT,
  groupSpots,
  spotMergeM,
  type Pt,
  type Spot,
} from "../src/corner/geometry";

/**
 * Every spot a corner's drawing holds at `widthPx` CSS pixels, from the records
 * file in the repo, grouped as the record layer groups them.
 */
export function spotsAt(slug: string, widthPx: number): Spot[] {
  const rows = JSON.parse(
    readFileSync(new URL(`../data/snapshots/${slug}/records.json`, import.meta.url), "utf8"),
  ) as { x: number; y: number }[];
  return groupSpots(
    rows.map((r): Pt => [r.x, r.y]),
    spotMergeM(widthPx),
  );
}

export function spotCountsAt(slug: string, widthPx: number): number[] {
  return spotsAt(slug, widthPx).map((s) => s.count);
}

/** The counts of ALWAYS_SHOWN_COUNT or more among `counts`, largest first. */
export function bigCounts(counts: readonly number[]): number[] {
  return counts.filter((c) => c >= ALWAYS_SHOWN_COUNT).sort((a, b) => b - a);
}

/**
 * Each count in `expected` that no shown label carries, one entry per missing label: two spots
 * of 21 need two labels reading 21.
 */
export function missingCounts(expected: readonly number[], shown: readonly number[]): number[] {
  const left = [...shown];
  return expected.filter((c) => {
    const at = left.indexOf(c);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

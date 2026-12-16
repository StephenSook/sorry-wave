// @ts-check
// The row checks of the seed, in one place. convex/seed.ts (seed:upsertRecords) refuses a batch
// with these rules, and scripts/seed.mjs runs the same rules over every row of a corner before
// it sends anything, so a bad row cannot stop a seed after earlier batches were written.
// Plain JavaScript, so the seed script runs it without a build step; types in record-checks.d.mts.

/** How each corner's records are drawn: arrows need vehicles placed on legs; dots have none. */
export const SOURCE_KINDS = Object.freeze({
  "nyc-atlantic-flatbush": "arrows",
  "chi-halsted-roosevelt": "arrows",
  "ga-chastain-frey": "dots",
  "ga-frey-skipspann": "dots",
});

/** Which open dataset each corner's records come from. */
export const SOURCES = Object.freeze({
  "nyc-atlantic-flatbush": "nyc",
  "chi-halsted-roosevelt": "chicago",
  "ga-chastain-frey": "gdot",
  "ga-frey-skipspann": "gdot",
});

/** A crash time as written in records.json: UTC, to the second. */
export const UTC_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Milliseconds since the epoch for a "YYYY-MM-DDTHH:MM:SSZ" date, or NaN for anything else.
 * @param {unknown} date
 * @returns {number}
 */
export function occurredAtOf(date) {
  return typeof date === "string" && UTC_SECOND.test(date) ? Date.parse(date) : NaN;
}

/**
 * The first row of a corner's snapshot that seed:upsertRecords would refuse, with the reason,
 * or undefined when every row is fine. The reason holds no record contents.
 * @param {readonly unknown[]} records
 * @param {{ sourceKind: "arrows" | "dots", legIds: ReadonlySet<string> }} corner
 * @returns {{ index: number, reason: string } | undefined}
 */
export function recordsProblem(records, corner) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (let index = 0; index < records.length; index++) {
    const row = /** @type {Record<string, unknown>} */ (records[index] ?? {});
    const key = row.sourceKey;
    if (typeof key !== "string" || key.length === 0 || seen.has(key)) {
      return { index, reason: "has a missing or repeated sourceKey" };
    }
    seen.add(key);
    if (!Number.isFinite(occurredAtOf(row.date))) return { index, reason: "has a bad date" };
    if (!Number.isFinite(row.x) || !Number.isFinite(row.y)) {
      return { index, reason: "has a bad position" };
    }
    const vehicles = Array.isArray(row.vehicles) ? row.vehicles : [];
    if (corner.sourceKind === "dots" && vehicles.length > 0) {
      return { index, reason: "has vehicles, but this is a dots corner" };
    }
    for (const vehicle of vehicles) {
      const leg = /** @type {{ leg?: unknown }} */ (vehicle ?? {}).leg;
      if (leg !== null && (typeof leg !== "string" || !corner.legIds.has(leg))) {
        return { index, reason: `names unknown leg ${JSON.stringify(leg)}` };
      }
    }
  }
  return undefined;
}

// @ts-check
// The row checks of the seed, in one place. convex/seed.ts (seed:upsertRecords) refuses a batch
// with these rules, and scripts/seed.mjs runs the same rules over every row of a corner before
// it sends anything, so a bad row cannot stop a seed after earlier batches were written. The
// rules mirror the mutation's argument validator field for field (snapshotRecord in
// convex/seed.ts, with `vehicle` and `maneuver` from convex/schema.ts), and a few are stricter.
// convex/corners.test.ts fails when the field and maneuver lists here drift from the validators.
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

/** Every maneuver a vehicle may carry, in the order of `maneuver` in convex/schema.ts. */
export const MANEUVERS = Object.freeze([
  "STRAIGHT",
  "LEFT",
  "RIGHT",
  "U_TURN",
  "STOPPED",
  "LANE_CHANGE",
  "BACKING",
  "PARKED",
  "OTHER",
]);

/** The fields of a snapshot row, in the order of snapshotRecord in convex/seed.ts. */
export const RECORD_FIELDS = Object.freeze([
  "sourceKey",
  "date",
  "x",
  "y",
  "collisionType",
  "vehicles",
  "pedBike",
]);

/** The fields of a vehicle, in the order of `vehicle` in convex/schema.ts. onRed is optional. */
export const VEHICLE_FIELDS = Object.freeze(["leg", "maneuver", "onRed"]);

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
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A field of `value` that `allowed` does not list, or undefined. Convex refuses an object with
 * a field its validator does not name.
 * @param {Record<string, unknown>} value
 * @param {readonly string[]} allowed
 * @returns {string | undefined}
 */
function unknownField(value, allowed) {
  return Object.keys(value).find((key) => !allowed.includes(key));
}

/**
 * Why seed:upsertRecords would refuse this vehicle, or undefined.
 * @param {unknown} vehicle
 * @param {ReadonlySet<string>} legIds
 * @returns {string | undefined}
 */
function vehicleProblem(vehicle, legIds) {
  if (!isObject(vehicle)) return "has a vehicle that is not an object";
  const extra = unknownField(vehicle, VEHICLE_FIELDS);
  if (extra !== undefined)
    return `has a vehicle field the server does not accept: ${JSON.stringify(extra)}`;
  const leg = vehicle.leg;
  if (leg !== null && typeof leg !== "string") return "has a vehicle with a missing or bad leg";
  if (typeof leg === "string" && !legIds.has(leg))
    return `names unknown leg ${JSON.stringify(leg)}`;
  if (!(/** @type {readonly unknown[]} */ (MANEUVERS).includes(vehicle.maneuver))) {
    return "has a vehicle with a missing or unknown maneuver";
  }
  if (vehicle.onRed !== undefined && typeof vehicle.onRed !== "boolean") {
    return "has a vehicle with an onRed that is not true or false";
  }
  return undefined;
}

/**
 * The first row of a corner's snapshot that seed:upsertRecords would refuse, with the reason,
 * or undefined when every row is fine. The reason holds no record values.
 * @param {readonly unknown[]} records
 * @param {{ sourceKind: "arrows" | "dots", legIds: ReadonlySet<string> }} corner
 * @returns {{ index: number, reason: string } | undefined}
 */
export function recordsProblem(records, corner) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (let index = 0; index < records.length; index++) {
    const row = records[index];
    if (!isObject(row)) return { index, reason: "is not an object" };
    const key = row.sourceKey;
    if (typeof key !== "string" || key.length === 0 || seen.has(key)) {
      return { index, reason: "has a missing or repeated sourceKey" };
    }
    seen.add(key);
    const extra = unknownField(row, RECORD_FIELDS);
    if (extra !== undefined) {
      return { index, reason: `has a field the server does not accept: ${JSON.stringify(extra)}` };
    }
    if (!Number.isFinite(occurredAtOf(row.date))) return { index, reason: "has a bad date" };
    if (!Number.isFinite(row.x) || !Number.isFinite(row.y)) {
      return { index, reason: "has a bad position" };
    }
    if (row.collisionType !== null && typeof row.collisionType !== "string") {
      return { index, reason: "has a collisionType that is not text or null" };
    }
    if (row.pedBike !== null && typeof row.pedBike !== "boolean") {
      return { index, reason: "has a pedBike that is not true, false or null" };
    }
    const vehicles = row.vehicles;
    if (!Array.isArray(vehicles)) return { index, reason: "has vehicles that are not a list" };
    if (corner.sourceKind === "dots" && vehicles.length > 0) {
      return { index, reason: "has vehicles, but this is a dots corner" };
    }
    for (const vehicle of vehicles) {
      const reason = vehicleProblem(vehicle, corner.legIds);
      if (reason !== undefined) return { index, reason };
    }
  }
  return undefined;
}

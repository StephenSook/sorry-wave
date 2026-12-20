// @ts-check
// The row checks of the seed, in one place. convex/seed.ts (seed:upsertRecords) refuses a batch
// with these rules, and scripts/seed.mjs runs the same rules over every row of a corner before
// it sends anything, so a bad row cannot stop a seed after earlier batches were written. The
// rules mirror the mutation's argument validator field for field (snapshotRecord in
// convex/seed.ts, with `vehicle` and `maneuver` from convex/schema.ts), and a few are stricter.
// convex/corners.test.ts fails when the field and maneuver lists here drift from the validators.
// Plain JavaScript, so the seed script runs it without a build step; types in record-checks.d.mts.

/** How each corner's records are drawn: arrows need vehicles placed on legs; dots have none. */
export const SOURCE_KINDS = /* @__PURE__ */ Object.freeze({
  "nyc-atlantic-flatbush": "arrows",
  "chi-halsted-roosevelt": "arrows",
  "ga-chastain-frey": "dots",
  "ga-frey-skipspann": "dots",
});

/** Which open dataset each corner's records come from. */
export const SOURCES = /* @__PURE__ */ Object.freeze({
  "nyc-atlantic-flatbush": "nyc",
  "chi-halsted-roosevelt": "chicago",
  "ga-chastain-frey": "gdot",
  "ga-frey-skipspann": "gdot",
});

/** Every maneuver a vehicle may carry, in the order of `maneuver` in convex/schema.ts. */
export const MANEUVERS = /* @__PURE__ */ Object.freeze([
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
export const RECORD_FIELDS = /* @__PURE__ */ Object.freeze([
  "sourceKey",
  "date",
  "x",
  "y",
  "collisionType",
  "vehicles",
  "pedBike",
]);

/** The fields of a vehicle, in the order of `vehicle` in convex/schema.ts. onRed is optional. */
export const VEHICLE_FIELDS = /* @__PURE__ */ Object.freeze(["leg", "maneuver", "onRed"]);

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
 * Why `value` is not a manifest retrieved_at, or undefined: it must be a UTC time to the second
 * on a day the calendar has, like "2026-12-16T01:12:30Z". data/attribution.ts dates the
 * Georgia credit by it.
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function retrievedAtProblem(value) {
  const ms = typeof value === "string" && UTC_SECOND.test(value) ? Date.parse(value) : NaN;
  // The round trip refuses a day the calendar does not have, such as 30 February.
  if (
    typeof value !== "string" ||
    !Number.isFinite(ms) ||
    new Date(ms).toISOString() !== value.replace("Z", ".000Z")
  ) {
    return "retrievedAt must be a UTC time to the second, like 2026-12-16T01:12:30Z";
  }
  return undefined;
}

const SHA256 = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether `value` is a "YYYY-MM-DD" day the calendar has. The round trip refuses month 13,
 * day 00, 31 February and 29 February outside a leap year, which Date.parse would roll into
 * another month: the count line names a window by its months (src/components/count.ts).
 * @param {unknown} value
 * @returns {boolean}
 */
function isCalendarDay(value) {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/**
 * The most records a snapshot may hold: seed:finishRecords takes the whole key list as one
 * array, and Convex caps an array at 8,192 elements (convex/seed.ts, finishRecords).
 */
export const MAX_SNAPSHOT_RECORDS = 8192;

/**
 * The text a snapshot's key list is hashed as: its sourceKeys sorted, as a JSON array. JSON
 * quotes each key, so no key can run into the next. seed:upsertCorner binds a snapshot to this
 * text's sha256 (keysSha256), and seed:finishRecords refuses any other key list.
 * @param {readonly string[]} keys
 * @returns {string}
 */
export function keyListText(keys) {
  return JSON.stringify([...keys].sort());
}

/**
 * The sha256 of keyListText(keys), as 64 lowercase hex characters. Web Crypto, so the same code
 * runs in Convex; the seed scripts hash the same text with node:crypto.
 * @param {readonly string[]} keys
 * @returns {Promise<string>}
 */
export async function keyListSha256(keys) {
  const bytes = new TextEncoder().encode(keyListText(keys));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The fields of a leg, in the order of `leg` in convex/schema.ts. */
export const LEG_FIELDS = /* @__PURE__ */ Object.freeze(["legId", "name", "bearingDeg"]);

/**
 * A leg id: its street in lower case, then a compass suffix ("chastain-e", "barrett-lakes-se").
 * streetOfLeg in src/kernel/place.ts reads the street by that suffix and throws on an id without
 * one, which would stop the text line's YES before it can reply.
 */
export const LEG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*-(?:n|ne|e|se|s|sw|w|nw)$/;

/**
 * The arguments seed:upsertCorner accepts, in the order of upsertCornerArgs in convex/seed.ts.
 * convex/corners.test.ts fails when the two drift.
 */
export const CORNER_ARG_FIELDS = /* @__PURE__ */ Object.freeze([
  "slug",
  "city",
  "radiusM",
  "legs",
  "snapshotSha256",
  "windowStart",
  "windowEnd",
  "retrievedAt",
  "rowCount",
  "keysSha256",
  "createOnly",
  "discardRefresh",
]);

/**
 * Every check seed:upsertCorner makes on a corner's metadata, in one table, in the order the
 * server runs them. convex/seed.ts (upsertCorner) refuses a corner with these rules, and
 * scripts/seed-core.mjs runs the same table on every corner before it sends anything, dry run
 * included, so the two cannot drift. The type checks mirror the mutation's argument validator,
 * which refuses those values before its handler runs. Each `problem` returns the reason, which
 * holds no corner values, or undefined.
 * @type {ReadonlyArray<{ name: string, problem: (corner: Record<string, unknown>) => string | undefined }>}
 */
export const CORNER_CHECKS = /* @__PURE__ */ Object.freeze([
  {
    // The argument validator refuses any field it does not name, before the handler runs.
    name: "fields",
    problem: (c) => {
      const extra = unknownField(c, CORNER_ARG_FIELDS);
      return extra === undefined
        ? undefined
        : `has a field seed:upsertCorner does not accept: ${JSON.stringify(extra)}`;
    },
  },
  {
    name: "slug",
    problem: (c) =>
      typeof c.slug === "string" &&
      Object.prototype.hasOwnProperty.call(SOURCES, c.slug) &&
      Object.prototype.hasOwnProperty.call(SOURCE_KINDS, c.slug)
        ? undefined
        : "slug is not one of the corners in data/record-checks.mjs",
  },
  {
    name: "snapshotSha256",
    problem: (c) =>
      typeof c.snapshotSha256 === "string" && SHA256.test(c.snapshotSha256)
        ? undefined
        : "snapshotSha256 must be 64 lowercase hex characters",
  },
  { name: "retrievedAt", problem: (c) => retrievedAtProblem(c.retrievedAt) },
  {
    name: "window days",
    problem: (c) =>
      isCalendarDay(c.windowStart) && isCalendarDay(c.windowEnd)
        ? undefined
        : "windowStart and windowEnd must be YYYY-MM-DD days the calendar has",
  },
  {
    name: "window order",
    problem: (c) =>
      /** @type {string} */ (c.windowStart) > /** @type {string} */ (c.windowEnd)
        ? "windowStart is after windowEnd"
        : undefined,
  },
  {
    // The count line says "within 40 m" and refuses a radius that is not whole.
    name: "radiusM",
    problem: (c) =>
      typeof c.radiusM === "number" && Number.isInteger(c.radiusM) && c.radiusM > 0
        ? undefined
        : "radiusM must be a positive whole number of meters",
  },
  {
    name: "city",
    problem: (c) =>
      typeof c.city === "string" && c.city.length > 0 ? undefined : "city must be non-empty text",
  },
  {
    name: "legs list",
    problem: (c) =>
      Array.isArray(c.legs) && c.legs.length > 0 ? undefined : "legs must be a non-empty list",
  },
  {
    name: "leg fields",
    problem: (c) =>
      /** @type {unknown[]} */ (c.legs).every(
        (leg) =>
          isObject(leg) &&
          unknownField(leg, LEG_FIELDS) === undefined &&
          typeof leg.legId === "string" &&
          typeof leg.name === "string" &&
          typeof leg.bearingDeg === "number" &&
          Number.isFinite(leg.bearingDeg),
      )
        ? undefined
        : "each leg must have exactly a text legId, a text name and a numeric bearingDeg",
  },
  {
    name: "legIds",
    problem: (c) => {
      const ids = /** @type {{ legId: string }[]} */ (c.legs).map((leg) => leg.legId);
      return ids.includes("") || new Set(ids).size !== ids.length
        ? "legs must have distinct, non-empty legIds"
        : undefined;
    },
  },
  {
    name: "legId compass",
    problem: (c) =>
      /** @type {{ legId: string }[]} */ (c.legs).every((leg) => LEG_ID.test(leg.legId))
        ? undefined
        : "each legId must be a lower-case street and a compass suffix: -n, -ne, -e, -se, -s, -sw, -w or -nw",
  },
  {
    name: "createOnly",
    problem: (c) =>
      c.createOnly === undefined || typeof c.createOnly === "boolean"
        ? undefined
        : "createOnly must be true or false when given",
  },
  {
    // The snapshot's key list, bound here and checked by seed:finishRecords. Only a createOnly
    // call, which sends no records, may leave it out.
    name: "key list",
    problem: (c) => {
      if (c.rowCount === undefined && c.keysSha256 === undefined) {
        return c.createOnly === true
          ? undefined
          : "rowCount and keysSha256 are required unless createOnly";
      }
      return typeof c.rowCount === "number" &&
        Number.isInteger(c.rowCount) &&
        c.rowCount >= 0 &&
        c.rowCount <= MAX_SNAPSHOT_RECORDS &&
        typeof c.keysSha256 === "string" &&
        SHA256.test(c.keysSha256)
        ? undefined
        : `rowCount must be a whole number from 0 to ${MAX_SNAPSHOT_RECORDS} and keysSha256 64 lowercase hex characters`;
    },
  },
]);

/**
 * The first reason seed:upsertCorner would refuse this corner, or undefined. Runs CORNER_CHECKS
 * in order; each check may assume every check before it passed.
 * @param {object} corner the upsertCorner arguments
 * @returns {string | undefined}
 */
export function cornerProblem(corner) {
  const c = /** @type {Record<string, unknown>} */ (corner);
  for (const check of CORNER_CHECKS) {
    const reason = check.problem(c);
    if (reason !== undefined) return reason;
  }
  return undefined;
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
 * or undefined when every row is fine. The reason holds no record values. A Georgia (gdot) row
 * is refused when it carries a vehicle or a movementKey, whatever the corner's sourceKind: a
 * Georgia row never yields a movement (convex/corners.ts `live` relies on it).
 * @param {readonly unknown[]} records
 * @param {{ source: "nyc" | "chicago" | "gdot", sourceKind: "arrows" | "dots", legIds: ReadonlySet<string> }} corner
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
    if (
      corner.source === "gdot" &&
      (Object.prototype.hasOwnProperty.call(row, "movementKey") ||
        (Array.isArray(row.vehicles) && row.vehicles.length > 0))
    ) {
      return {
        index,
        reason: "carries a vehicle or a movementKey, but Georgia (gdot) rows never have a movement",
      };
    }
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

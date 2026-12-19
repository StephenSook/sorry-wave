// The crash-record build of the Python bake (scripts/data/arrow_bake.py, snapshot_lib.py,
// bake_chicago.py and bake_nyc.py), ported for the daily refresh (convex/recordsRefresh.ts).
// Framework-free: no Convex, no fetch. convex/socrataParse.node.test.ts runs the committed raw
// pulls in data/raw/<slug>/ through it and requires the committed records.json, value for value.
//
// Where JavaScript and Python differ, this follows Python: float `%` takes the divisor's sign,
// round(x, 2) rounds an exact half to even, and a local time that occurs twice (or never) at a
// daylight-saving change is read as zoneinfo reads it with fold=0. Anything the bake would
// refuse, this refuses too (ParseError); a few inputs the bake would read, such as a number
// written with an underscore, are refused here as well, so a run fails rather than guesses.

/** Thrown for a row the bake would refuse. The refresh records the failure and stops. */
export class ParseError extends Error {}

export const RADIUS_M = 40;
export const SERVER_RADIUS_M = 60;
/** One request every 9 s to a city's data site, as in the bake (GOV_PACE_S). */
export const GOV_PACE_MS = 9_000;

export type Maneuver =
  | "STRAIGHT"
  | "LEFT"
  | "RIGHT"
  | "U_TURN"
  | "STOPPED"
  | "LANE_CHANGE"
  | "BACKING"
  | "PARKED"
  | "OTHER";

export type Leg = { legId: string; bearingDeg: number };
export type CornerGeo = { center: { lat: number; lon: number }; legs: readonly Leg[] };
export type Row = Record<string, unknown>;

export type RefreshVehicle = { leg: string | null; maneuver: Maneuver; onRed?: true };
export type RefreshRecord = {
  sourceKey: string;
  date: string;
  x: number;
  y: number;
  collisionType: string | null;
  vehicles: RefreshVehicle[];
  pedBike: boolean;
};

type Crash = {
  key: string;
  /** Milliseconds since the epoch, UTC. */
  when: number;
  lat: number | null;
  lon: number | null;
  collisionType: string | null;
  pedBike: boolean;
};
type Unit = { heading: number | null; maneuver: Maneuver; onRed: boolean };

// ---------------------------------------------------------------------------------------------
// Python's rules

/** Python's float `a % b` for b > 0: the result takes the divisor's sign. */
function pyMod(a: number, b: number): number {
  const m = a % b;
  return m !== 0 && m < 0 ? m + b : m === 0 ? 0 : m;
}

/** Python's round(x, 2): the exact binary value rounded to 2 places, an exact half to even. */
export function round2(x: number): number {
  // toFixed rounds the exact binary value, so it matches Python except on an exact half, which
  // toFixed rounds up. An exact half at 2 places is a multiple of 1/8 that is not one of 1/100.
  if (Number.isInteger(x * 8) && !Number.isInteger(x * 100)) {
    const lo = Math.floor(x * 100);
    const even = lo % 2 === 0 ? lo : lo + 1;
    return even / 100;
  }
  return Number(x.toFixed(2));
}

/** Python's str() of a JSON value, as the bake's map lookups see it. */
function pyStr(value: unknown, missing = ""): string {
  if (value === undefined) return missing;
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  return String(value);
}

function blank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && !value.trim());
}

const DECIMAL = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

function coordinate(value: unknown, limit: number, name: string, what: string): number {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new ParseError(`${what} has a ${name} that is not a number`);
  }
  if (typeof value === "string" && !DECIMAL.test(value)) {
    throw new ParseError(`${what} has a ${name} that is not a number`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit) {
    throw new ParseError(`${what} has a ${name} out of range`);
  }
  return n;
}

/** The crash's position, or both null when both are absent or blank (counted, never placed). */
function readLatLon(row: Row, what: string): [number, number] | [null, null] {
  const lat = row.latitude;
  const lon = row.longitude;
  if (blank(lat) && blank(lon)) return [null, null];
  return [coordinate(lat, 90, "latitude", what), coordinate(lon, 180, "longitude", what)];
}

// ---------------------------------------------------------------------------------------------
// Time

const pad = (n: number) => String(n).padStart(2, "0");

/** The nth Sunday of a month (1-based), as a day of the month. */
function nthSunday(year: number, month: number, n: number): number {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + 7 * (n - 1);
}

/**
 * A local wall time in a US zone as UTC milliseconds, read as Python's zoneinfo reads it with
 * fold=0: in the spring gap the offset from before the change (standard time), and in the
 * autumn hour that occurs twice the first one (daylight time). So daylight time holds from
 * 03:00 on the second Sunday of March to 02:00 on the first Sunday of November, in wall time.
 * These are the rules from 2007; an earlier date is refused, never guessed.
 */
export function zonedToUtc(
  standardOffsetHours: number,
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
): number {
  if (y < 2007) throw new ParseError(`a crash dated ${y} is older than the time rules here`);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const dstFrom = Date.UTC(y, 2, nthSunday(y, 3, 2), 3);
  const dstTo = Date.UTC(y, 10, nthSunday(y, 11, 1), 2);
  const offset = standardOffsetHours + (wall >= dstFrom && wall < dstTo ? 1 : 0);
  return wall - offset * 3_600_000;
}

/** "%Y-%m-%dT%H:%M:%SZ", as the bake's iso_utc writes it. */
export function isoUtc(ms: number): string {
  const t = new Date(ms);
  return (
    `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}` +
    `T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}Z`
  );
}

function validDate(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

// ---------------------------------------------------------------------------------------------
// Geometry (snapshot_lib.py)

const DEG = Math.PI / 180;

/** The plan formula for local metres around a corner centre (drawing coordinates). */
export function localXy(lat0: number, lon0: number, lat: number, lon: number): [number, number] {
  const x = (lon - lon0) * Math.cos(lat0 * DEG) * 111320.0;
  const y = (lat - lat0) * 110540.0;
  return [x, y];
}

/** WGS84 ellipsoid distance (Vincenty inverse), the bake's 40 m radius filter. */
export function geodesicM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const b = (1 - f) * a;
  const bigL = (lon2 - lon1) * DEG;
  const u1 = Math.atan((1 - f) * Math.tan(lat1 * DEG));
  const u2 = Math.atan((1 - f) * Math.tan(lat2 * DEG));
  const su1 = Math.sin(u1);
  const cu1 = Math.cos(u1);
  const su2 = Math.sin(u2);
  const cu2 = Math.cos(u2);
  let lam = bigL;
  let ss = 0;
  let cs = 0;
  let sig = 0;
  let c2a = 0;
  let c2sm = 0;
  let converged = false;
  for (let i = 0; i < 200; i++) {
    const sl = Math.sin(lam);
    const cl = Math.cos(lam);
    const p = cu2 * sl;
    const q = cu1 * su2 - su1 * cu2 * cl;
    ss = Math.sqrt(p * p + q * q);
    if (ss === 0) return 0;
    cs = su1 * su2 + cu1 * cu2 * cl;
    sig = Math.atan2(ss, cs);
    const sa = (cu1 * cu2 * sl) / ss;
    c2a = 1 - sa * sa;
    c2sm = c2a ? cs - (2 * su1 * su2) / c2a : 0;
    const c = (f / 16) * c2a * (4 + f * (4 - 3 * c2a));
    const prev = lam;
    lam = bigL + (1 - c) * f * sa * (sig + c * ss * (c2sm + c * cs * (-1 + 2 * c2sm * c2sm)));
    if (Math.abs(lam - prev) < 1e-12) {
      converged = true;
      break;
    }
  }
  if (!converged) throw new ParseError("the geodesic did not converge");
  const uSq = (c2a * (a * a - b * b)) / (b * b);
  const bigA = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const bigB = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const ds =
    bigB *
    ss *
    (c2sm +
      (bigB / 4) *
        (cs * (-1 + 2 * c2sm * c2sm) -
          (bigB / 6) * c2sm * (-3 + 4 * ss * ss) * (-3 + 4 * c2sm * c2sm)));
  return b * bigA * (sig - ds);
}

const TENTHS_PER_TURN = 3600;
const HALF_TURN_TENTHS = 1800;
const MAX_OFF_TENTHS = 450;
const MIN_MARGIN_TENTHS = 150;

/** An angle as whole tenths of a degree in [0, 3600), or null when it is not finite. */
function toTenths(deg: number): number | null {
  if (!Number.isFinite(deg)) return null;
  const t = Math.floor(pyMod(deg, 360) * 10 + 0.5);
  return t === TENTHS_PER_TURN ? 0 : t;
}

function angDiffTenths(a: number, b: number): number {
  let d = a - b;
  if (d > HALF_TURN_TENTHS) d -= TENTHS_PER_TURN;
  else if (d <= -HALF_TURN_TENTHS) d += TENTHS_PER_TURN;
  return Math.abs(d);
}

/**
 * The approach leg: the leg whose outward bearing is nearest heading + 180. Null when the
 * heading is missing, when the best leg is more than 45.0 degrees off, or when it beats the
 * runner-up by less than 15.0 degrees. Worked in whole tenths, as place_leg and the kernel.
 */
export function placeLeg(heading: number | null, legs: readonly Leg[]): string | null {
  if (heading === null || legs.length === 0) return null;
  const h = toTenths(heading);
  if (h === null) return null;
  const target = (h + HALF_TURN_TENTHS) % TENTHS_PER_TURN;
  const ranked = legs.map((leg) => {
    const b = toTenths(leg.bearingDeg);
    if (b === null) throw new ParseError(`leg ${leg.legId} has a bearing that is not finite`);
    return [angDiffTenths(target, b), leg.legId] as const;
  });
  ranked.sort((p, q) => p[0] - q[0] || (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0));
  const [bestDiff, bestId] = ranked[0];
  const runnerDiff = ranked.length > 1 ? ranked[1][0] : TENTHS_PER_TURN;
  if (bestDiff > MAX_OFF_TENTHS || runnerDiff - bestDiff < MIN_MARGIN_TENTHS) return null;
  return bestId;
}

// ---------------------------------------------------------------------------------------------
// The two cities (bake_chicago.py, bake_nyc.py)

export type Adapter = {
  slug: "chi-halsted-roosevelt" | "nyc-atlantic-flatbush";
  crashBase: string;
  vehBase: string;
  crashMeta: string;
  vehMeta: string;
  key: string;
  vehId: string;
  crashSelect: readonly string[];
  vehSelect: readonly string[];
  vehOrder: string;
  idChunk: number;
  parseCrash(row: Row): Crash;
  parseUnit(row: Row): Unit | null;
  pedBike(crash: Crash, units: readonly Row[]): boolean;
};

const CHI_HEADINGS: Record<string, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};
const CHI_MANEUVER: Record<string, readonly [Maneuver, boolean]> = {
  "STRAIGHT AHEAD": ["STRAIGHT", false],
  "TURNING LEFT": ["LEFT", false],
  "TURNING RIGHT": ["RIGHT", false],
  "TURNING ON RED": ["OTHER", true],
  "U-TURN": ["U_TURN", false],
  "SLOW/STOP IN TRAFFIC": ["STOPPED", false],
  "SLOW/STOP - LEFT TURN": ["LEFT", false],
  "SLOW/STOP - RIGHT TURN": ["RIGHT", false],
  "SLOW/STOP - LOAD/UNLOAD": ["STOPPED", false],
  "CHANGING LANES": ["LANE_CHANGE", false],
  MERGING: ["LANE_CHANGE", false],
  BACKING: ["BACKING", false],
  PARKED: ["PARKED", false],
  "PARKED IN TRAFFIC LANE": ["PARKED", false],
};
const CHI_PED_BIKE_UNITS = new Set(["PEDESTRIAN", "BICYCLE", "NON-MOTOR VEHICLE"]);
const CHI_PED_BIKE_CRASH_TYPES = new Set(["PEDESTRIAN", "PEDALCYCLIST"]);

const own = <T>(map: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

export const CHICAGO: Adapter = {
  slug: "chi-halsted-roosevelt",
  crashBase: "https://data.cityofchicago.org/resource/85ca-t3if.json",
  vehBase: "https://data.cityofchicago.org/resource/68nd-jvt3.json",
  crashMeta: "https://data.cityofchicago.org/api/views/85ca-t3if.json",
  vehMeta: "https://data.cityofchicago.org/api/views/68nd-jvt3.json",
  key: "crash_record_id",
  vehId: "crash_unit_id",
  crashSelect: ["crash_record_id", "crash_date", "latitude", "longitude", "first_crash_type"],
  vehSelect: [
    "crash_unit_id",
    "crash_record_id",
    "unit_no",
    "unit_type",
    "travel_direction",
    "maneuver",
  ],
  vehOrder: "crash_record_id,unit_no",
  idChunk: 40,
  parseCrash(row) {
    const what = `Chicago crash ${pyStr(row.crash_record_id, "None")}`;
    const [lat, lon] = readLatLon(row, what);
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(
      pyStr(row.crash_date).slice(0, 19),
    );
    if (m === null) throw new ParseError(`${what} has an unreadable date`);
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 59) {
      throw new ParseError(`${what} has an unreadable date`);
    }
    if (typeof row.crash_record_id !== "string") throw new ParseError(`${what} has no text key`);
    const first = row.first_crash_type;
    return {
      key: row.crash_record_id,
      when: zonedToUtc(-6, y, mo, d, h, mi, s),
      lat,
      lon,
      collisionType: typeof first === "string" ? first : null,
      pedBike: typeof first === "string" && CHI_PED_BIKE_CRASH_TYPES.has(first),
    };
  },
  parseUnit(row) {
    if (pyStr(row.unit_type).toUpperCase() === "PEDESTRIAN") return null;
    const [maneuver, onRed] = own(CHI_MANEUVER, pyStr(row.maneuver).toUpperCase()) ?? [
      "OTHER",
      false,
    ];
    return {
      heading: own(CHI_HEADINGS, pyStr(row.travel_direction).toUpperCase()) ?? null,
      maneuver,
      onRed,
    };
  },
  pedBike(crash, units) {
    return (
      crash.pedBike || units.some((u) => CHI_PED_BIKE_UNITS.has(pyStr(u.unit_type).toUpperCase()))
    );
  },
};

const NYC_HEADINGS: Record<string, number> = {
  North: 0,
  Northeast: 45,
  East: 90,
  Southeast: 135,
  South: 180,
  Southwest: 225,
  West: 270,
  Northwest: 315,
};
const NYC_PRE_CRASH: Record<string, readonly [Maneuver, boolean]> = {
  "Going Straight Ahead": ["STRAIGHT", false],
  "Making Left Turn": ["LEFT", false],
  "Making Left Turn on Red": ["LEFT", true],
  "Making Right Turn": ["RIGHT", false],
  "Making Right Turn on Red": ["RIGHT", true],
  "Making U Turn": ["U_TURN", false],
  "Stopped in Traffic": ["STOPPED", false],
  "Slowing or Stopping": ["STOPPED", false],
  "Changing Lanes": ["LANE_CHANGE", false],
  Merging: ["LANE_CHANGE", false],
  Backing: ["BACKING", false],
  Parked: ["PARKED", false],
};
const NYC_HURT = [
  "number_of_pedestrians_injured",
  "number_of_pedestrians_killed",
  "number_of_cyclist_injured",
  "number_of_cyclist_killed",
] as const;
const WHOLE = /^\s*[+-]?\d+\s*$/;

/** Python's int() of the text the bake reads, refusing anything that is not a whole number. */
function pyInt(text: string, what: string): number {
  if (!WHOLE.test(text)) throw new ParseError(`${what} has a count that is not a whole number`);
  return Number(text);
}

export const NEW_YORK: Adapter = {
  slug: "nyc-atlantic-flatbush",
  crashBase: "https://data.cityofnewyork.us/resource/h9gi-nx95.json",
  vehBase: "https://data.cityofnewyork.us/resource/bm4k-52h4.json",
  crashMeta: "https://data.cityofnewyork.us/api/views/h9gi-nx95.json",
  vehMeta: "https://data.cityofnewyork.us/api/views/bm4k-52h4.json",
  key: "collision_id",
  vehId: "unique_id",
  crashSelect: ["collision_id", "crash_date", "crash_time", "latitude", "longitude", ...NYC_HURT],
  vehSelect: ["collision_id", "unique_id", "vehicle_type", "travel_direction", "pre_crash"],
  vehOrder: "collision_id,unique_id",
  idChunk: 100,
  parseCrash(row) {
    const what = `NYC crash ${pyStr(row.collision_id, "None")}`;
    const [lat, lon] = readLatLon(row, what);
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(pyStr(row.crash_date).slice(0, 10));
    const clock = pyStr(row.crash_time).trim().split(":").slice(0, 2);
    if (day === null || clock.length !== 2 || !clock.every((p) => WHOLE.test(p))) {
      throw new ParseError(`${what} has an unreadable date or time`);
    }
    const [y, mo, d] = day.slice(1).map(Number);
    const [h, mi] = clock.map(Number);
    if (!validDate(y, mo, d) || h < 0 || h > 23 || mi < 0 || mi > 59) {
      throw new ParseError(`${what} has an unreadable date or time`);
    }
    let hurt = 0;
    for (const k of NYC_HURT) {
      const v = row[k];
      // Python: int(row.get(k) or 0). A falsy value (missing, null, "", 0) counts as 0.
      hurt += v === undefined || v === null || v === "" || v === 0 ? 0 : pyInt(String(v), what);
    }
    if (typeof row.collision_id !== "string") throw new ParseError(`${what} has no text key`);
    return {
      key: row.collision_id,
      when: zonedToUtc(-5, y, mo, d, h, mi, 0),
      lat,
      lon,
      collisionType: null,
      pedBike: hurt > 0,
    };
  },
  parseUnit(row) {
    const [maneuver, onRed] = own(NYC_PRE_CRASH, pyStr(row.pre_crash)) ?? ["OTHER", false];
    return {
      heading: own(NYC_HEADINGS, pyStr(row.travel_direction)) ?? null,
      maneuver,
      onRed,
    };
  },
  pedBike(crash) {
    return crash.pedBike;
  },
};

export const ADAPTERS: Readonly<Record<Adapter["slug"], Adapter>> = {
  "chi-halsted-roosevelt": CHICAGO,
  "nyc-atlantic-flatbush": NEW_YORK,
};

// ---------------------------------------------------------------------------------------------
// The build (arrow_bake.py)

/** The crash keys within 40 m and dated no later than `retrievedMs`, as the pull selects them. */
export function keysWithin(ad: Adapter, corner: CornerGeo, crashes: readonly Row[]): string[] {
  const { lat: lat0, lon: lon0 } = corner.center;
  const keys = new Set<string>();
  for (const row of crashes) {
    const crash = ad.parseCrash(row);
    if (crash.lat === null || crash.lon === null) continue;
    if (geodesicM(lat0, lon0, crash.lat, crash.lon) <= RADIUS_M) keys.add(crash.key);
  }
  return [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The records the bake builds from a pull: every crash within 40 m, dated no later than
 * `retrievedMs`, with its vehicles placed on legs, sorted by date then key. Refuses what
 * load_raw and build refuse: a crash key twice, a vehicle row without a text key or id, or a
 * vehicle id twice.
 */
export function buildRecords(
  ad: Adapter,
  corner: CornerGeo,
  crashes: readonly Row[],
  vehicles: readonly Row[],
  retrievedMs: number,
): { records: RefreshRecord[]; flagged: number; missing: number } {
  const { lat: lat0, lon: lon0 } = corner.center;
  const unitsByKey = new Map<string, Row[]>();
  const vehIds = new Set<string>();
  for (const row of vehicles) {
    const key = row[ad.key];
    if (typeof key !== "string") throw new ParseError(`a vehicle row lacks a text ${ad.key}`);
    const vid = row[ad.vehId];
    if (typeof vid !== "string" || !vid.trim()) {
      throw new ParseError(`a vehicle row lacks a text ${ad.vehId}`);
    }
    if (vehIds.has(vid)) throw new ParseError(`vehicle ${ad.vehId} ${vid} appears twice`);
    vehIds.add(vid);
    const list = unitsByKey.get(key);
    if (list) list.push(row);
    else unitsByKey.set(key, [row]);
  }
  const records: RefreshRecord[] = [];
  const seen = new Set<string>();
  let flagged = 0;
  let missing = 0;
  for (const row of crashes) {
    const crash = ad.parseCrash(row);
    if (seen.has(crash.key)) throw new ParseError(`crash key ${crash.key} appears twice`);
    seen.add(crash.key);
    if (crash.lat === null || crash.lon === null) {
      missing++;
      continue;
    }
    if (geodesicM(lat0, lon0, crash.lat, crash.lon) > RADIUS_M) continue;
    if (crash.when > retrievedMs) {
      flagged++;
      continue;
    }
    const [x, y] = localXy(lat0, lon0, crash.lat, crash.lon);
    const units = unitsByKey.get(crash.key) ?? [];
    const vehs: RefreshVehicle[] = [];
    for (const unitRow of units) {
      const unit = ad.parseUnit(unitRow);
      if (unit === null) continue;
      const veh: RefreshVehicle = {
        leg: placeLeg(unit.heading, corner.legs),
        maneuver: unit.maneuver,
      };
      if (unit.onRed) veh.onRed = true;
      vehs.push(veh);
    }
    records.push({
      sourceKey: crash.key,
      date: isoUtc(crash.when),
      x: round2(x),
      y: round2(y),
      collisionType: crash.collisionType,
      vehicles: vehs,
      pedBike: ad.pedBike(crash, units),
    });
  }
  records.sort((a, b) =>
    a.date < b.date
      ? -1
      : a.date > b.date
        ? 1
        : a.sourceKey < b.sourceKey
          ? -1
          : a.sourceKey > b.sourceKey
            ? 1
            : 0,
  );
  return { records, flagged, missing };
}

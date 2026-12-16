// Checks on the committed crash snapshots and corner files. Georgia crash rows are not in
// the repo (see data/README.md), so for Georgia these tests read only the committed
// manifest and verification files. Script refusal tests run the bake scripts on temp files.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DATA = join(ROOT, "data");
const PY = process.env.PYTHON ?? "python3";

type Manifest = {
  source: string;
  dataset_ids: string[];
  query: string;
  center_name: string;
  radius_m: number;
  window_start: string;
  window_end: string;
  retrieved_at: string;
  row_count: number;
  flagged_count: number;
  missing_coords_count: number;
  sha256: string;
  records_in_repo: boolean;
};

type Vehicle = { leg: string | null; maneuver: string; onRed?: boolean };
type CrashRecord = {
  sourceKey: string;
  date: string;
  x: number;
  y: number;
  collisionType: string | null;
  vehicles: Vehicle[];
  pedBike: boolean | null;
};

type Leg = {
  legId: string;
  name: string;
  bearingDeg: number;
  carriagewayBearings: number[];
  carriagewayAzimuths: number[];
  osmWayIds: number[];
};
type Corner = {
  slug: string;
  center: { lat: number; lon: number };
  radius_m: number;
  legs: Leg[];
  spikes: { name: string; entersRadius40: boolean; nearestM: number | null }[];
};

const MANIFEST_KEYS = [
  "center_name",
  "dataset_ids",
  "flagged_count",
  "missing_coords_count",
  "query",
  "radius_m",
  "records_in_repo",
  "retrieved_at",
  "row_count",
  "sha256",
  "source",
  "window_end",
  "window_start",
];
const RECORD_KEYS = ["collisionType", "date", "pedBike", "sourceKey", "vehicles", "x", "y"];
const MANEUVERS = new Set([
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
const FORBIDDEN = ["PEDESTRIAN", "FIRST_HARMFUL_EVENT"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const GA = ["ga-chastain-frey", "ga-frey-skipspann"] as const;
const ARROW = ["nyc-atlantic-flatbush", "chi-halsted-roosevelt"] as const;

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const manifest = (slug: string) =>
  readJson<Manifest>(join(DATA, "snapshots", slug, "manifest.json"));
const corner = (slug: string) => readJson<Corner>(join(DATA, "corners", `${slug}.json`));
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const angDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
};
const legBearing = (c: Corner, legId: string) => {
  const leg = c.legs.find((l) => l.legId === legId);
  if (!leg) throw new Error(`${c.slug} has no leg ${legId}`);
  return leg.bearingDeg;
};
const run = (script: string, args: string[]) =>
  spawnSync(PY, [join(ROOT, "scripts", "data", script), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });

const tmp = () => mkdtempSync(join(tmpdir(), "sorry-wave-data-"));

// Synthetic NYC and Chicago pulls for the bake and recount tests. Every row below is made up
// and sits at the real corner centre, so it falls inside the 40 m circle. None is a real crash.
type Row = Record<string, string>;
const synthCity = {
  nyc: {
    slug: "nyc-atlantic-flatbush",
    script: "bake_nyc.py",
    crash: (id: string, extra: Row = {}): Row => {
      const { lat, lon } = corner("nyc-atlantic-flatbush").center;
      return {
        collision_id: id,
        crash_date: "2025-03-01T00:00:00.000",
        crash_time: "12:00",
        latitude: String(lat),
        longitude: String(lon),
        number_of_pedestrians_injured: "0",
        number_of_pedestrians_killed: "0",
        number_of_cyclist_injured: "0",
        number_of_cyclist_killed: "0",
        ...extra,
      };
    },
    vehicle: (crashId: string, vehId: string, extra: Row = {}): Row => ({
      collision_id: crashId,
      unique_id: vehId,
      vehicle_type: "Sedan",
      travel_direction: "North",
      pre_crash: "Going Straight Ahead",
      ...extra,
    }),
  },
  chi: {
    slug: "chi-halsted-roosevelt",
    script: "bake_chicago.py",
    crash: (id: string, extra: Row = {}): Row => {
      const { lat, lon } = corner("chi-halsted-roosevelt").center;
      return {
        crash_record_id: id,
        crash_date: "2025-03-01T12:00:00.000",
        latitude: String(lat),
        longitude: String(lon),
        first_crash_type: "ANGLE",
        ...extra,
      };
    },
    vehicle: (crashId: string, vehId: string, extra: Row = {}): Row => ({
      crash_unit_id: vehId,
      crash_record_id: crashId,
      unit_no: "1",
      unit_type: "DRIVER",
      travel_direction: "N",
      maneuver: "STRAIGHT AHEAD",
      ...extra,
    }),
  },
} as const;

/** Writes a synthetic pull under <dir>/raw/<slug>/ with the real capture note (same centre). */
function synthPull(
  city: keyof typeof synthCity,
  crashes: Row[],
  vehicles: Row[],
): { dir: string; raw: string; out: string } {
  const { slug } = synthCity[city];
  const dir = tmp();
  const raw = join(dir, "raw");
  mkdirSync(join(raw, slug), { recursive: true });
  writeFileSync(join(raw, slug, "crashes.json"), JSON.stringify(crashes));
  writeFileSync(join(raw, slug, "vehicles.json"), JSON.stringify(vehicles));
  writeFileSync(
    join(raw, slug, "capture.json"),
    readFileSync(join(DATA, "raw", slug, "capture.json")),
  );
  return { dir, raw, out: join(dir, "snapshots") };
}

function bakeSynth(city: keyof typeof synthCity, crashes: Row[], vehicles: Row[]) {
  const pull = synthPull(city, crashes, vehicles);
  const res = run(synthCity[city].script, [
    "--from-raw",
    "--raw-dir",
    pull.raw,
    "--out-dir",
    pull.out,
  ]);
  return { ...pull, res, slug: synthCity[city].slug };
}

// Synthetic GDOT Crash Data Dashboard export rows at the Chastain x Frey centre. Made up, not
// real crashes. `when` is Georgia local time, as the export writes it; "null" leaves a cell blank.
const GA_HEADER = [
  "# Serious Injuries",
  "Date",
  "Time",
  "Manner of Collision (Crash Level) ",
  "Latitude",
  "Longitude",
];
const csvCell = (v: unknown) => `"${(v === "null" ? "" : String(v)).replace(/"/g, '""')}"`;
const gaRow = (id: number, lon: unknown, lat: unknown, when = "2025-03-01 07:00:00") => {
  const [date, time] = when.split(" ");
  return [id, date, time, "Angle Crash", lat, lon].map(csvCell).join(",");
};

function gaBox(rows: string[]) {
  const dir = tmp();
  const csv = join(dir, "export.csv");
  writeFileSync(csv, [GA_HEADER.map(csvCell).join(","), ...rows].join("\n") + "\n");
  return {
    dir,
    csv,
    capture: join(dir, "export.capture.json"),
    priv: join(dir, "private"),
    man: join(dir, "manifests"),
  };
}

const runGdot = (b: ReturnType<typeof gaBox>, extra: string[] = []) =>
  run("bake_gdot.py", [
    "--export",
    b.csv,
    "--slug",
    "ga-chastain-frey",
    "--private-dir",
    b.priv,
    "--manifest-dir",
    b.man,
    ...extra,
  ]);

/** Runs recount.py on one slug of a synthetic pull and its baked output. */
const recountSynth = (pull: { raw: string; out: string }, slug: string) =>
  run("recount.py", ["--slug", slug, "--raw-dir", pull.raw, "--snapshots-dir", pull.out]);

function walkJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJson(path));
    else if (entry.name.endsWith(".json")) out.push(path);
  }
  return out;
}

describe("Georgia manifests (records stay outside the repo)", () => {
  it.each(GA)("%s has no records file in the repo", (slug) => {
    expect(existsSync(join(DATA, "snapshots", slug, "records.json"))).toBe(false);
    expect(manifest(slug).records_in_repo).toBe(false);
  });

  // Known answers from a separate count of the same GDOT export (pyproj geodesic, its own
  // CSV read and time conversion), stated as UTC days like the records.
  it("Chastain x Frey: 226 records, 2021-01-13 to 2025-12-20", () => {
    const m = manifest("ga-chastain-frey");
    expect(m.row_count).toBe(226);
    expect([m.window_start, m.window_end]).toEqual(["2021-01-13", "2025-12-20"]);
  });

  it("Frey x Skip Spann: 98 records, 2021-02-04 to 2025-12-18", () => {
    const m = manifest("ga-frey-skipspann");
    expect(m.row_count).toBe(98);
    expect([m.window_start, m.window_end]).toEqual(["2021-02-04", "2025-12-18"]);
  });

  it.each(GA)("%s manifest has every field, radius 40, and no flagged rows", (slug) => {
    const m = manifest(slug);
    expect(Object.keys(m).sort()).toEqual(MANIFEST_KEYS);
    expect(m.radius_m).toBe(40);
    expect(m.flagged_count).toBe(0);
    expect(m.missing_coords_count).toBe(0);
    expect(m.window_end <= m.retrieved_at.slice(0, 10)).toBe(true);
    expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each(GA)("%s verification.json agrees with the committed manifest", (slug) => {
    const dir = join(DATA, "snapshots", slug);
    const v = readJson<{
      slug: string;
      sha256: string;
      row_count: number;
      window_start: string;
      window_end: string;
      manifest_file_sha256: string;
      checks: { name: string; pass: boolean }[];
      all_pass: boolean;
    }>(join(dir, "verification.json"));
    const m = manifest(slug);
    expect(v.slug).toBe(slug);
    expect(v.manifest_file_sha256).toBe(sha256(join(dir, "manifest.json")));
    expect(v.sha256).toBe(m.sha256);
    expect(v.row_count).toBe(m.row_count);
    expect([v.window_start, v.window_end]).toEqual([m.window_start, m.window_end]);
    expect(v.checks.length).toBeGreaterThanOrEqual(12);
    expect(v.checks.every((c) => c.pass)).toBe(true);
    expect(v.all_pass).toBe(true);
  });
});

describe.each(ARROW)("%s snapshot", (slug) => {
  const dir = join(DATA, "snapshots", slug);
  const records = readJson<CrashRecord[]>(join(dir, "records.json"));
  const m = manifest(slug);
  const c = corner(slug);
  const legIds = new Set(c.legs.map((l) => l.legId));

  it("manifest has every field and matches the records file", () => {
    expect(Object.keys(m).sort()).toEqual(MANIFEST_KEYS);
    expect(m.records_in_repo).toBe(true);
    expect(m.radius_m).toBe(40);
    // The committed pulls hold no row without coordinates.
    expect(m.missing_coords_count).toBe(0);
    expect(records.length).toBe(m.row_count);
    expect(records.length).toBeGreaterThan(50);
    expect(sha256(join(dir, "records.json"))).toBe(m.sha256);
    expect([records[0].date.slice(0, 10), records.at(-1)!.date.slice(0, 10)]).toEqual([
      m.window_start,
      m.window_end,
    ]);
  });

  it("every record has the record shape, a past date and a point within 40 m", () => {
    const retrieved = Date.parse(m.retrieved_at);
    const keys = new Set<string>();
    for (const r of records) {
      expect(Object.keys(r).sort()).toEqual(RECORD_KEYS);
      expect(r.date).toMatch(ISO);
      expect(Date.parse(r.date)).toBeLessThanOrEqual(retrieved);
      expect(Math.hypot(r.x, r.y)).toBeLessThanOrEqual(40);
      expect(keys.has(r.sourceKey)).toBe(false);
      keys.add(r.sourceKey);
      expect(typeof r.pedBike).toBe("boolean");
      for (const v of r.vehicles) {
        expect(MANEUVERS.has(v.maneuver)).toBe(true);
        expect(v.leg === null || legIds.has(v.leg)).toBe(true);
        expect(v.onRed === undefined || v.onRed === true).toBe(true);
      }
    }
  });

  it("records are sorted by date, then key", () => {
    const sorted = [...records].sort((a, b) =>
      a.date === b.date ? (a.sourceKey < b.sourceKey ? -1 : 1) : a.date < b.date ? -1 : 1,
    );
    expect(records.map((r) => r.sourceKey)).toEqual(sorted.map((r) => r.sourceKey));
  });

  it("places some vehicles on legs and leaves the rest unplaced", () => {
    const vehicles = records.flatMap((r) => r.vehicles);
    const placed = vehicles.filter((v) => v.leg !== null).length;
    expect(placed).toBeGreaterThan(0);
    expect(placed).toBeLessThanOrEqual(vehicles.length);
  });
});

describe("no forbidden GDOT fields anywhere in committed data", () => {
  it("no JSON file under data/ has a PEDESTRIAN or FIRST_HARMFUL_EVENT key", () => {
    const files = walkJson(DATA);
    expect(files.length).toBeGreaterThanOrEqual(10);
    const keysOf = (value: unknown, out: Set<string>): Set<string> => {
      if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
      else if (value !== null && typeof value === "object")
        for (const [k, v] of Object.entries(value)) {
          out.add(k);
          keysOf(v, out);
        }
      return out;
    };
    let seen = 0;
    for (const file of files) {
      const keys = keysOf(readJson<unknown>(file), new Set());
      seen += keys.size;
      for (const key of FORBIDDEN) expect(keys.has(key), `${file} ${key}`).toBe(false);
    }
    expect(seen).toBeGreaterThan(50);
  });
});

describe("corner legs match the known OSM bearings", () => {
  // Leg bearingDeg is the road's own direction where it crosses the 45 m circle.
  it("Atlantic x Flatbush leg directions are within 3 degrees of 118/295 and 149/334", () => {
    const c = corner("nyc-atlantic-flatbush");
    expect(c.legs).toHaveLength(4);
    expect(angDiff(legBearing(c, "atlantic-se"), 118)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "atlantic-nw"), 295)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "flatbush-se"), 149)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "flatbush-nw"), 334)).toBeLessThanOrEqual(3);
  });

  it("4th Avenue does not enter the 40 m circle at Atlantic x Flatbush", () => {
    const spike = corner("nyc-atlantic-flatbush").spikes.find((s) => s.name === "4th Avenue");
    expect(spike?.entersRadius40).toBe(false);
    expect(spike?.nearestM).toBeGreaterThan(40);
  });

  it("Halsted x Roosevelt has four legs on Chicago's north-south, east-west grid", () => {
    const c = corner("chi-halsted-roosevelt");
    expect(c.legs).toHaveLength(4);
    expect(angDiff(legBearing(c, "halsted-n"), 0)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "roosevelt-e"), 90)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "halsted-s"), 180)).toBeLessThanOrEqual(3);
    expect(angDiff(legBearing(c, "roosevelt-w"), 270)).toBeLessThanOrEqual(3);
  });

  // The Chastain x Frey known answers are where each carriageway crosses the 45 m circle,
  // seen from the centre, so they are checked against carriagewayBearings.
  it("Chastain x Frey carriageways cross the circle at 327, 143, 66 and 90, 212 and 235", () => {
    const c = corner("ga-chastain-frey");
    const cuts = (legId: string) => {
      const leg = c.legs.find((l) => l.legId === legId);
      if (!leg) throw new Error(`no leg ${legId}`);
      return leg.carriagewayBearings;
    };
    const near = (got: number[], want: number[]) => {
      expect(got).toHaveLength(want.length);
      got.forEach((g, i) => expect(angDiff(g, want[i])).toBeLessThanOrEqual(3));
    };
    expect(c.legs).toHaveLength(4);
    near(cuts("frey-nw"), [327]);
    near(cuts("barrett-lakes-se"), [143]);
    near(cuts("chastain-e"), [66, 90]);
    near(cuts("chastain-sw"), [212, 235]);
  });

  it("Frey x Skip Spann has three legs", () => {
    const c = corner("ga-frey-skipspann");
    expect(c.legs.map((l) => l.legId).sort()).toEqual(["frey-n", "frey-sw", "skip-spann-e"]);
  });

  it("every corner file carries the OSM licence notice and its raw file hash", () => {
    for (const slug of [...GA, ...ARROW]) {
      const c = readJson<{
        licence: string;
        geometry_source: { raw_file: string; raw_sha256: string };
      }>(join(DATA, "corners", `${slug}.json`));
      expect(c.licence).toMatch(/Open Database License/);
      expect(sha256(join(ROOT, c.geometry_source.raw_file))).toBe(c.geometry_source.raw_sha256);
    }
  });
});

describe("recount from the raw pulls agrees with the snapshots", () => {
  it("recount.py reproduces the NYC and Chicago counts, windows and hashes", () => {
    const res = run("recount.py", ["--slug", ARROW[0], "--slug", ARROW[1]]);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const lines = res.stdout.trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const [i, slug] of ARROW.entries()) {
      const m = manifest(slug);
      expect(lines[i]).toBe(
        `${slug} ${m.row_count} ${m.window_start}..${m.window_end} ${m.sha256} ` +
          `missing=${m.missing_coords_count}`,
      );
    }
  });
});

describe("the bake scripts refuse bad input and write nothing", () => {
  it("bake_osm refuses an Overpass body without an elements list", () => {
    const dir = tmp();
    const raw = join(dir, "raw.json");
    const out = join(dir, "corner.json");
    writeFileSync(raw, JSON.stringify({ version: 0.6, elements: "nope" }));
    const res = run("bake_osm.py", ["--slug", ARROW[0], "--raw-file", raw, "--out", out]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED/);
    expect(existsSync(out)).toBe(false);
  });

  it("bake_osm refuses an HTML page served in place of JSON", () => {
    const dir = tmp();
    const raw = join(dir, "raw.json");
    const out = join(dir, "corner.json");
    writeFileSync(raw, "<!DOCTYPE html><html><body>Too many requests</body></html>");
    const res = run("bake_osm.py", ["--slug", ARROW[0], "--raw-file", raw, "--out", out]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/HTML/);
    expect(existsSync(out)).toBe(false);
  });

  it("bake_gdot refuses an export without the columns it needs and writes nothing", () => {
    const dir = tmp();
    const csv = join(dir, "export.csv");
    writeFileSync(csv, '"Date","Latitude"\n"2025-03-01","34.03299"\n');
    const priv = join(dir, "private");
    const man = join(dir, "manifests");
    const res = run("bake_gdot.py", [
      "--export",
      csv,
      "--private-dir",
      priv,
      "--manifest-dir",
      man,
      "--retrieved-at",
      "2026-12-16T00:00:00Z",
    ]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED/);
    expect(existsSync(priv)).toBe(false);
    expect(existsSync(man)).toBe(false);
  });

  it("bake_gdot flags a year-3202 row, a future row and a row with no time, and keeps them out", () => {
    // Synthetic export rows at the Chastain x Frey centre, not real crashes.
    const b = gaBox([
      gaRow(1, -84.57977, 34.03299, "2025-03-01 07:00:00"),
      gaRow(2, -84.57977, 34.03299, "3202-01-05 07:00:00"),
      gaRow(3, -84.57977, 34.03299, "2027-06-01 08:00:00"),
      gaRow(4, -84.57977, 34.03299, "2025-04-01 "),
    ]);
    const res = runGdot(b, ["--retrieved-at", "2026-12-16T00:00:00Z"]);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const records = readJson<CrashRecord[]>(join(b.priv, "ga-chastain-frey", "records.json"));
    expect(records).toHaveLength(1);
    expect(records[0].date).toBe("2025-03-01T12:00:00Z");
    expect(records[0].collisionType).toBe("Angle Crash");
    expect(records[0].vehicles).toEqual([]);
    expect(Object.keys(records[0]).sort()).toEqual(RECORD_KEYS);
    const flags = readJson<{ sourceKey: string; reason: string }[]>(
      join(b.priv, "gdot-flags.json"),
    );
    expect(flags.map((f) => f.reason).sort()).toEqual([
      "dated after the export was retrieved",
      "dated after the export was retrieved",
      "no time of day",
    ]);
    expect(flags.every((f) => /^gdd-[0-9a-f]{20}$/.test(f.sourceKey))).toBe(true);
    const m = readJson<Manifest>(join(b.man, "ga-chastain-frey", "manifest.json"));
    expect(m.row_count).toBe(1);
    expect(m.flagged_count).toBe(3);
    expect(readFileSync(join(b.priv, "ga-chastain-frey", "records.json"), "utf8")).not.toMatch(
      /Serious Injuries/,
    );
  });
});

describe("arrow bakes on synthetic pulls (made-up rows, not real crashes)", () => {
  it("a clean synthetic pull bakes one record with one vehicle", () => {
    const { res, out, slug } = bakeSynth(
      "nyc",
      [synthCity.nyc.crash("A")],
      [synthCity.nyc.vehicle("A", "17")],
    );
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const records = readJson<CrashRecord[]>(join(out, slug, "records.json"));
    expect(records.map((r) => [r.sourceKey, r.vehicles.length])).toEqual([["A", 1]]);
  });

  it.each([
    ["nyc", "unique_id"],
    ["chi", "crash_unit_id"],
  ] as const)("%s bake refuses a repeated vehicle %s and writes nothing", (city, field) => {
    const c = synthCity[city];
    const { res, out } = bakeSynth(
      city,
      [c.crash("A")],
      [c.vehicle("A", "17"), c.vehicle("A", "17")],
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(new RegExp(`REFUSED.*${field}`));
    expect(existsSync(out)).toBe(false);
  });

  it.each(["nyc", "chi"] as const)("%s bake refuses a vehicle row with no id", (city) => {
    const c = synthCity[city];
    const vehicle = c.vehicle("A", "17");
    delete vehicle[city === "nyc" ? "unique_id" : "crash_unit_id"];
    const { res, out } = bakeSynth(city, [c.crash("A")], [vehicle]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED/);
    expect(existsSync(out)).toBe(false);
  });

  // NYC pedBike comes from the four injury and death counts only (data/README.md).
  it("NYC pedBike is false for a bicycle in the vehicle table with no one hurt", () => {
    const { res, out, slug } = bakeSynth(
      "nyc",
      [synthCity.nyc.crash("A"), synthCity.nyc.crash("B", { number_of_cyclist_injured: "1" })],
      [
        synthCity.nyc.vehicle("A", "17", { vehicle_type: "Bicycle" }),
        synthCity.nyc.vehicle("B", "18", { vehicle_type: "Bicycle" }),
      ],
    );
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const records = readJson<CrashRecord[]>(join(out, slug, "records.json"));
    expect(records.map((r) => [r.sourceKey, r.pedBike])).toEqual([
      ["A", false],
      ["B", true],
    ]);
  });

  it("Chicago pedBike is true when a unit is a bicycle (involvement, as documented)", () => {
    const { res, out, slug } = bakeSynth(
      "chi",
      [synthCity.chi.crash("A"), synthCity.chi.crash("B")],
      [
        synthCity.chi.vehicle("A", "17", { unit_type: "BICYCLE" }),
        synthCity.chi.vehicle("B", "18"),
      ],
    );
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const records = readJson<CrashRecord[]>(join(out, slug, "records.json"));
    expect(records.map((r) => [r.sourceKey, r.pedBike])).toEqual([
      ["A", true],
      ["B", false],
    ]);
  });
});

describe("coordinates: malformed stops the bake, missing is counted (synthetic rows)", () => {
  it.each([
    ["nyc", "latitude", "unknown"],
    ["chi", "latitude", "unknown"],
    ["nyc", "latitude", "NaN"],
    ["chi", "longitude", "Infinity"],
    ["nyc", "latitude", "123.4"],
    ["chi", "longitude", "-200"],
    ["nyc", "latitude", ""],
  ] as const)("%s bake refuses %s %j beside a valid crash", (city, field, value) => {
    const c = synthCity[city];
    const { res, out } = bakeSynth(
      city,
      [c.crash("A"), c.crash("B", { [field]: value })],
      [c.vehicle("A", "17")],
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED.*(latitude|longitude)/);
    expect(existsSync(out)).toBe(false);
  });

  it.each(["nyc", "chi"] as const)(
    "%s counts a crash with no coordinates in the manifest and recount agrees",
    (city) => {
      const c = synthCity[city];
      const noCoords = c.crash("B");
      delete noCoords.latitude;
      delete noCoords.longitude;
      const baked = bakeSynth(city, [c.crash("A"), noCoords], [c.vehicle("A", "17")]);
      expect(baked.res.stderr).toBe("");
      expect(baked.res.status).toBe(0);
      const dir = join(baked.out, baked.slug);
      const records = readJson<CrashRecord[]>(join(dir, "records.json"));
      expect(records.map((r) => r.sourceKey)).toEqual(["A"]);
      expect(readJson<Manifest>(join(dir, "manifest.json")).missing_coords_count).toBe(1);
      const rc = recountSynth(baked, baked.slug);
      expect(rc.stderr).toBe("");
      expect(rc.status).toBe(0);
    },
  );

  it("recount refuses a raw pull with a malformed coordinate", () => {
    const c = synthCity.nyc;
    const baked = bakeSynth("nyc", [c.crash("A")], [c.vehicle("A", "17")]);
    expect(baked.res.status).toBe(0);
    writeFileSync(
      join(baked.raw, baked.slug, "crashes.json"),
      JSON.stringify([c.crash("A"), c.crash("B", { latitude: "unknown" })]),
    );
    const rc = recountSynth(baked, baked.slug);
    expect(rc.status).toBe(1);
    expect(rc.stderr).toMatch(/cannot recount.*latitude/);
  });

  const bakeGa = (rows: string[]) => {
    const b = gaBox(rows);
    return { ...b, res: runGdot(b, ["--retrieved-at", "2026-12-16T00:00:00Z"]) };
  };

  it.each([
    ["longitude out of range", "500", "34.03299"],
    ["latitude not finite", "-84.57977", "NaN"],
    ["only longitude missing", "null", "34.03299"],
    ["longitude not a number", "true", "34.03299"],
  ])("bake_gdot refuses an export row with %s", (_name, x, y) => {
    const { res, priv, man } = bakeGa([gaRow(1, -84.57977, 34.03299), gaRow(2, x, y)]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED/);
    expect(existsSync(priv)).toBe(false);
    expect(existsSync(man)).toBe(false);
  });

  it("bake_gdot counts an export row with no coordinates in the manifest", () => {
    const { res, man } = bakeGa([gaRow(1, -84.57977, 34.03299), gaRow(2, "null", "null")]);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const m = readJson<Manifest>(join(man, "ga-chastain-frey", "manifest.json"));
    expect([m.row_count, m.missing_coords_count]).toEqual([1, 1]);
  });
});

describe("Georgia retrieval time is saved with the export, not read from its file clock", () => {
  // Synthetic export: one crash before the download (Dec 1) and one after it (Dec 2). The
  // file's modified time is then moved to Dec 3, as a copy or a touch would do.
  const PULLED = "2026-12-01T00:00:00Z";
  const twoRows = () =>
    gaBox([
      gaRow(1, -84.57977, 34.03299, "2025-03-01 07:00:00"),
      gaRow(2, -84.57977, 34.03299, "2026-12-02 07:00:00"),
    ]);
  const touch = (path: string) => {
    const later = new Date("2026-12-03T00:00:00Z");
    utimesSync(path, later, later);
  };

  it("the first bake saves the retrieval time beside the export", () => {
    const b = twoRows();
    const res = runGdot(b, ["--retrieved-at", PULLED]);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const capture = readJson<{ retrieved_at: string; file_sha256: string }>(b.capture);
    expect(capture.retrieved_at).toBe(PULLED);
    expect(capture.file_sha256).toBe(sha256(b.csv));
  });

  it("a rebake after the file clock moved keeps the original time and count", () => {
    const b = twoRows();
    expect(runGdot(b, ["--retrieved-at", PULLED]).status).toBe(0);
    touch(b.csv);
    const res = runGdot(b);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const m = readJson<Manifest>(join(b.man, "ga-chastain-frey", "manifest.json"));
    expect([m.retrieved_at, m.row_count, m.flagged_count]).toEqual([PULLED, 1, 1]);
  });

  it("recount uses the saved time, so it still agrees after the file clock moved", () => {
    const b = twoRows();
    expect(runGdot(b, ["--retrieved-at", PULLED]).status).toBe(0);
    touch(b.csv);
    const rc = run("recount.py", [
      "--slug",
      "ga-chastain-frey",
      "--export",
      b.csv,
      "--private-dir",
      b.priv,
      "--snapshots-dir",
      b.man,
    ]);
    expect(rc.stderr).toBe("");
    expect(rc.status).toBe(0);
  });

  it("bake_gdot refuses a --retrieved-at that disagrees with the saved time", () => {
    const b = twoRows();
    expect(runGdot(b, ["--retrieved-at", PULLED]).status).toBe(0);
    const res = runGdot(b, ["--retrieved-at", "2026-12-05T00:00:00Z"]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED.*retriev/);
  });

  it("bake_gdot refuses a first bake with no --retrieved-at and writes nothing", () => {
    const b = twoRows();
    const res = runGdot(b);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED.*--retrieved-at/);
    expect(existsSync(b.capture)).toBe(false);
    expect(existsSync(b.priv)).toBe(false);
  });

  it("bake_gdot refuses an export that changed since its time was saved", () => {
    const b = twoRows();
    expect(runGdot(b, ["--retrieved-at", PULLED]).status).toBe(0);
    writeFileSync(
      b.csv,
      [GA_HEADER.map(csvCell).join(","), gaRow(1, -84.57977, 34.03299)].join("\n"),
    );
    const res = runGdot(b);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/REFUSED.*changed/);
  });
});

describe("recount rebuilds every record from the raw pull (synthetic rows)", () => {
  type Baked = { out: string; slug: string };

  /** Edits a baked records file and re-pins the manifest's sha256 to the edited bytes, the way
   * a bake bug would leave things: count, dates, window and hash all still agree. */
  function tamper(baked: Baked, edit: (records: CrashRecord[]) => void) {
    const dir = join(baked.out, baked.slug);
    const records = readJson<CrashRecord[]>(join(dir, "records.json"));
    edit(records);
    writeFileSync(join(dir, "records.json"), JSON.stringify(records));
    const m = readJson<Manifest>(join(dir, "manifest.json"));
    m.sha256 = sha256(join(dir, "records.json"));
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
  }

  // A sits at the centre. B is 50 m north: inside the 60 m pull, outside the 40 m snapshot,
  // at the same time as A. Each has one vehicle heading north.
  const pair = (city: keyof typeof synthCity) => {
    const c = synthCity[city];
    const { lat } = corner(c.slug).center;
    return bakeSynth(
      city,
      [c.crash("A"), c.crash("B", { latitude: String(lat + 50 / 110540) })],
      [c.vehicle("A", "17"), c.vehicle("B", "18")],
    );
  };

  it.each(["nyc", "chi"] as const)("%s: an untouched bake recounts clean", (city) => {
    const baked = pair(city);
    expect(baked.res.status).toBe(0);
    const records = readJson<CrashRecord[]>(join(baked.out, baked.slug, "records.json"));
    expect(records.map((r) => [r.sourceKey, r.vehicles.length])).toEqual([["A", 1]]);
    expect(records[0].vehicles[0].leg).not.toBeNull();
    const rc = recountSynth(baked, baked.slug);
    expect(rc.stderr).toBe("");
    expect(rc.status).toBe(0);
  });

  const otherLeg = (slug: string, leg: string | null) =>
    corner(slug).legs.find((l) => l.legId !== leg)!.legId;

  it.each([
    [
      "a crash from outside 40 m swapped in at the same time",
      (r: CrashRecord[]) => {
        r[0].sourceKey = "B";
      },
    ],
    [
      "a vehicle moved to another leg",
      (r: CrashRecord[], slug: string) => {
        r[0].vehicles[0].leg = otherLeg(slug, r[0].vehicles[0].leg);
      },
    ],
    [
      "a vehicle's maneuver changed",
      (r: CrashRecord[]) => {
        r[0].vehicles[0].maneuver = "LEFT";
      },
    ],
    [
      "a vehicle dropped",
      (r: CrashRecord[]) => {
        r[0].vehicles = [];
      },
    ],
    [
      "pedBike flipped",
      (r: CrashRecord[]) => {
        r[0].pedBike = !r[0].pedBike;
      },
    ],
    [
      "the point moved 1 m",
      (r: CrashRecord[]) => {
        r[0].x += 1;
      },
    ],
  ])("recount catches %s, with the manifest hash re-pinned", (_name, edit) => {
    for (const city of ["nyc", "chi"] as const) {
      const baked = pair(city);
      expect(baked.res.status).toBe(0);
      tamper(baked, (r) => edit(r, baked.slug));
      const rc = recountSynth(baked, baked.slug);
      expect(rc.status).toBe(1);
      expect(rc.stderr).toMatch(/MISMATCH/);
    }
  });

  it.each([
    ["a repeated crash key", "crashes.json"],
    ["a repeated vehicle id", "vehicles.json"],
  ])("recount refuses a raw pull with %s", (_name, file) => {
    const baked = pair("nyc");
    expect(baked.res.status).toBe(0);
    const path = join(baked.raw, baked.slug, file);
    const rows = readJson<Row[]>(path);
    writeFileSync(path, JSON.stringify([...rows, rows[0]]));
    const rc = recountSynth(baked, baked.slug);
    expect(rc.status).toBe(1);
    expect(rc.stderr).toMatch(/cannot recount.*twice/);
  });
});

describe("bake_osm counts each road crossing of the 45 m circle once (made-up lines)", () => {
  /** Runs bake_osm.cuts on a polyline in local metres; returns [position, azimuth] pairs. */
  const cutsOf = (points: number[][]) => {
    const code = [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(join(ROOT, "scripts", "data"))})`,
      "import bake_osm",
      "pts = [tuple(p) for p in json.loads(sys.argv[1])]",
      "out = [[round(p, 6), round(a, 6)] for p, a in bake_osm.cuts(pts, 45.0)]",
      "print(json.dumps(out))",
    ].join("\n");
    const res = spawnSync(PY, ["-c", code, JSON.stringify(points)], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    });
    expect(res.stderr).toBe("");
    return JSON.parse(res.stdout) as number[][];
  };

  it.each([
    // The review's input: one crossing at the bend (0, 45). The road's direction there is the
    // segment outside the circle, (0, 45) to (10, 55): azimuth 45.
    [
      "a bend exactly on the circle",
      [
        [0, 0],
        [0, 45],
        [10, 55],
      ],
      [[0, 45]],
    ],
    [
      "a straight road through a vertex on the circle",
      [
        [0, 0],
        [0, 45],
        [0, 90],
      ],
      [[0, 0]],
    ],
    [
      "a segment tangent to the circle",
      [
        [-10, 45],
        [10, 45],
      ],
      [],
    ],
    [
      "a vertex touching the circle from outside",
      [
        [-10, 50],
        [0, 45],
        [10, 50],
      ],
      [],
    ],
    [
      "a vertex touching the circle from inside",
      [
        [-10, 40],
        [0, 45],
        [10, 40],
      ],
      [],
    ],
    [
      "a road ending on the circle from inside",
      [
        [0, 0],
        [0, 45],
      ],
      [],
    ],
    [
      "a road starting on the circle going out",
      [
        [0, 45],
        [0, 90],
      ],
      [[0, 0]],
    ],
    [
      "a road starting on the circle going in, out the far side",
      [
        [0, 45],
        [0, -90],
      ],
      [[180, 180]],
    ],
    [
      "a chord in and out of the circle",
      [
        [-60, 0],
        [60, 0],
      ],
      [
        [270, 270],
        [90, 90],
      ],
    ],
    [
      "one crossing between vertices",
      [
        [0, 0],
        [0, 90],
      ],
      [[0, 0]],
    ],
  ])("%s", (_name, points, want) => {
    expect(cutsOf(points)).toEqual(want);
  });
});

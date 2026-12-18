// The map draws every committed crash record the same way from the pile's few fields
// (convex/corners.ts, recordView) as it did when the pile also sent each record's vehicles.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { movementKeyOf } from "../convex/seed";
import { glyphs, timeAxis } from "../src/machine/glyphs";

const DATA = fileURLToPath(new URL(".", import.meta.url));
const readJson = <T>(...parts: string[]): T =>
  JSON.parse(readFileSync(join(DATA, ...parts), "utf8")) as T;

type Vehicle = { leg: string | null; maneuver: string };
type SnapshotRecord = { date: string; x: number; y: number; vehicles: Vehicle[] };
type Leg = { legId: string; bearingDeg: number };
type Drawn = { kind: "arrow"; key: string; bearing: number } | { kind: "dot" };

/** The rule src/machine/glyphs.ts drew by while the pile sent vehicles, kept here to compare. */
function drawnFromVehicles(legs: readonly Leg[], vehicles: Vehicle[], key?: string): Drawn {
  if (key) {
    const vehicle = vehicles.find(
      (v) =>
        v.leg &&
        v.leg + ":" + v.maneuver === key &&
        ["STRAIGHT", "RIGHT", "LEFT", "U_TURN"].includes(v.maneuver),
    );
    const leg = legs.find((l) => l.legId === vehicle?.leg);
    if (leg) return { kind: "arrow", key, bearing: leg.bearingDeg };
  }
  return { kind: "dot" };
}

// The two corners whose records are in the repository. Georgia records carry no vehicles and
// no movement, so they are dots both ways.
it.each(["chi-halsted-roosevelt", "nyc-atlantic-flatbush"])(
  "draws each %s record as it did when the pile sent vehicles",
  (slug) => {
    const corner = readJson<{ legs: Leg[] }>("corners", `${slug}.json`);
    const manifest = readJson<{ window_start: string; window_end: string }>(
      "snapshots",
      slug,
      "manifest.json",
    );
    const records = readJson<SnapshotRecord[]>("snapshots", slug, "records.json");
    const legs = corner.legs.map(({ legId, bearingDeg }) => ({ legId, bearingDeg }));
    // As seed:upsertRecords stores each record and corners:pile then sends it.
    const rows = records.map((r, i) => {
      const movementKey = movementKeyOf(r.vehicles);
      return {
        _id: `r${i}`,
        date: r.date.slice(0, 10),
        x: r.x,
        y: r.y,
        ...(movementKey === undefined ? {} : { movementKey }),
      };
    });
    const axis = timeAxis(
      { windowStart: manifest.window_start, windowEnd: manifest.window_end },
      Date.UTC(2027, 0, 1),
    );

    const drawn = glyphs({ corner: { sourceKind: "arrows", legs }, records: rows }, axis);
    const before = records.map((r, i) => drawnFromVehicles(legs, r.vehicles, rows[i].movementKey));

    expect(drawn).toHaveLength(records.length);
    expect(
      drawn.map((g): Drawn =>
        g.kind === "arrow" ? { kind: "arrow", key: g.key!, bearing: g.bearing! } : { kind: "dot" },
      ),
    ).toEqual(before);
    // Both kinds are present, so the comparison covers arrows and dots.
    const arrows = before.filter((g) => g.kind === "arrow").length;
    expect(arrows).toBeGreaterThan(0);
    expect(arrows).toBeLessThan(records.length);
  },
);

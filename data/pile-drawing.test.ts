// The map draws every committed crash record the same way from the pile's few fields
// (convex/corners.ts, recordView) as it did when the pile also sent each record's vehicles.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { movementFieldsOf } from "../src/kernel/movements";
import { glyphs, timeAxis } from "../src/machine/glyphs";

const DATA = fileURLToPath(new URL(".", import.meta.url));
const readJson = <T>(...parts: string[]): T =>
  JSON.parse(readFileSync(join(DATA, ...parts), "utf8")) as T;

type Vehicle = { leg: string | null; maneuver: string };
type SnapshotRecord = { date: string; x: number; y: number; vehicles: Vehicle[] };
type Leg = { legId: string; bearingDeg: number };
type Drawn = { kind: "arrow"; key: string; bearing: number } | { kind: "dot" };

/**
 * The rule src/machine/glyphs.ts drew by while the pile sent vehicles, written again here to
 * compare: the arrow of the first vehicle placed on a leg that went straight or turned.
 */
function drawnFromVehicles(legs: readonly Leg[], vehicles: Vehicle[]): Drawn {
  const first = vehicles.find(
    (v) => v.leg && ["STRAIGHT", "RIGHT", "LEFT", "U_TURN"].includes(v.maneuver),
  );
  const leg = legs.find((l) => l.legId === first?.leg);
  return first && leg
    ? { kind: "arrow", key: `${first.leg}:${first.maneuver}`, bearing: leg.bearingDeg }
    : { kind: "dot" };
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
    // As corners:pile sends each record.
    const rows = records.map((r, i) => ({
      _id: `r${i}`,
      date: r.date.slice(0, 10),
      x: r.x,
      y: r.y,
      ...movementFieldsOf(r.vehicles),
    }));
    const axis = timeAxis(
      { windowStart: manifest.window_start, windowEnd: manifest.window_end },
      Date.UTC(2027, 0, 1),
    );

    const drawn = glyphs({ corner: { sourceKind: "arrows", legs }, records: rows }, axis);
    const before = records.map((r) => drawnFromVehicles(legs, r.vehicles));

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

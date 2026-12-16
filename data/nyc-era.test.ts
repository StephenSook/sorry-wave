// Pins what data/README.md says about NYC vehicle rows before 2016, recounted from the committed
// raw pull (data/raw/nyc-atlantic-flatbush) joined to the committed snapshot on collision_id.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DATA = fileURLToPath(new URL(".", import.meta.url));
const read = <T>(...parts: string[]): T =>
  JSON.parse(readFileSync(join(DATA, ...parts), "utf8")) as T;

type Crash = { collision_id: string; crash_date: string };
type Vehicle = {
  collision_id: string;
  pre_crash?: string | null;
  travel_direction?: string | null;
};
type SnapshotRow = { sourceKey: string; date: string; vehicles: { leg: string | null }[] };

const crashes = read<Crash[]>("raw", "nyc-atlantic-flatbush", "crashes.json");
const vehicles = read<Vehicle[]>("raw", "nyc-atlantic-flatbush", "vehicles.json");
const snapshot = read<SnapshotRow[]>("snapshots", "nyc-atlantic-flatbush", "records.json");

const crashDate = new Map(crashes.map((c) => [String(c.collision_id), c.crash_date.slice(0, 10)]));
const inSnapshot = new Set(snapshot.map((r) => r.sourceKey));
const filled = (v: string | null | undefined) => typeof v === "string" && v.trim() !== "";
const before2016 = vehicles.filter(
  (v) => inSnapshot.has(String(v.collision_id)) && crashDate.get(String(v.collision_id))! < "2016",
);

describe("NYC vehicle rows of crashes before 2016 (Atlantic x Flatbush)", () => {
  it("number 538, from 270 crashes", () => {
    expect(before2016).toHaveLength(538);
    expect(new Set(before2016.map((v) => v.collision_id)).size).toBe(270);
  });

  it("have no travel direction, but 245 of them have a pre-crash action", () => {
    expect(before2016.filter((v) => filled(v.travel_direction))).toHaveLength(0);
    expect(before2016.filter((v) => filled(v.pre_crash))).toHaveLength(245);
  });

  it("give the first travel direction on a crash of 2016-03-16, after pre-crash from 2014-05-18", () => {
    const first = (pick: (v: Vehicle) => boolean) =>
      vehicles
        .filter((v) => inSnapshot.has(String(v.collision_id)) && pick(v))
        .map((v) => crashDate.get(String(v.collision_id))!)
        .sort()[0];
    expect(first((v) => filled(v.travel_direction))).toBe("2016-03-16");
    expect(first((v) => filled(v.pre_crash))).toBe("2014-05-18");
  });

  it("place no vehicle of a crash before 2016 on a leg in the snapshot", () => {
    const early = snapshot.filter((r) => r.date < "2016");
    expect(early).toHaveLength(270);
    expect(early.flatMap((r) => r.vehicles).filter((v) => v.leg !== null)).toEqual([]);
  });
});

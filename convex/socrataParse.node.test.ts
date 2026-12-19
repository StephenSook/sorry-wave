// The refresh's port of the bake (convex/socrataParse.ts) against the bake itself: the committed
// raw pulls in data/raw/<slug>/ go through the port, and every record must equal the committed
// data/snapshots/<slug>/records.json, value for value, in the same order.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ADAPTERS,
  buildRecords,
  isoUtc,
  ParseError,
  placeLeg,
  round2,
  zonedToUtc,
  type CornerGeo,
  type Row,
} from "./socrataParse";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;

describe("the port builds the committed records from the committed raw pull", () => {
  for (const slug of ["chi-halsted-roosevelt", "nyc-atlantic-flatbush"] as const) {
    it(slug, () => {
      const corner = json(`data/corners/${slug}.json`) as CornerGeo;
      const crashes = json(`data/raw/${slug}/crashes.json`) as Row[];
      const vehicles = json(`data/raw/${slug}/vehicles.json`) as Row[];
      const capture = json(`data/raw/${slug}/capture.json`) as { retrieved_at: string };
      const manifest = json(`data/snapshots/${slug}/manifest.json`) as { row_count: number };
      const want = json(`data/snapshots/${slug}/records.json`) as unknown[];

      const got = buildRecords(
        ADAPTERS[slug],
        corner,
        crashes,
        vehicles,
        Date.parse(capture.retrieved_at),
      );
      // A floor, so an empty pull cannot pass as equal.
      expect(want.length).toBe(manifest.row_count);
      expect(want.length).toBeGreaterThan(300);
      expect(got.records).toEqual(want);
    });
  }
});

describe("Python's rules", () => {
  it("rounds an exact half to even and everything else as toFixed", () => {
    expect(round2(0.125)).toBe(0.12);
    expect(round2(0.375)).toBe(0.38);
    expect(round2(-0.125)).toBe(-0.12);
    expect(round2(1.005)).toBe(1); // 1.005 is 1.00499... in binary
    expect(round2(12.3456)).toBe(12.35);
  });

  it("reads a US local time as zoneinfo does with fold=0", () => {
    // Chicago, 2021: daylight time from Mar 14 02:00 to Nov 7 02:00.
    const chi = (mo: number, d: number, h: number, mi = 0) =>
      isoUtc(zonedToUtc(-6, 2021, mo, d, h, mi, 0));
    expect(chi(3, 14, 1, 59)).toBe("2021-03-14T07:59:00Z"); // before the gap, standard
    expect(chi(3, 14, 2, 30)).toBe("2021-03-14T08:30:00Z"); // in the gap: standard (fold=0)
    expect(chi(3, 14, 3, 0)).toBe("2021-03-14T08:00:00Z"); // after the gap, daylight
    expect(chi(11, 7, 1, 30)).toBe("2021-11-07T06:30:00Z"); // twice: the first, daylight
    expect(chi(11, 7, 2, 0)).toBe("2021-11-07T08:00:00Z"); // after, standard
    expect(() => zonedToUtc(-5, 2006, 7, 1, 12, 0, 0)).toThrow(ParseError);
  });

  it("places a leg in whole tenths, as the bake and the kernel do", () => {
    const legs = [
      { legId: "a", bearingDeg: 0 },
      { legId: "b", bearingDeg: 90 },
    ];
    expect(placeLeg(180, legs)).toBe("a"); // heading south comes from the north leg
    expect(placeLeg(-180, legs)).toBe("a"); // a negative heading wraps as in Python
    expect(placeLeg(null, legs)).toBeNull();
    expect(placeLeg(225, legs)).toBeNull(); // 45 off both: no margin
    // Target 1.4: leg a is 1.4 off and leg c 16.4 off, a margin of exactly 15.0 degrees,
    // which is enough. In floats 17.8 - 1.4 is 16.400000000000002; in tenths it is exact.
    const near = (c: number) => placeLeg(181.4, [legs[0], { legId: "c", bearingDeg: c }]);
    expect(near(17.8)).toBe("a");
    expect(near(17.7)).toBeNull(); // a margin of 14.9
    // The same answers from the bake itself (snapshot_lib.place_leg), run once by hand.
  });

  it("leaves out a crash dated after the pull, and counts it as flagged", () => {
    const slug = "chi-halsted-roosevelt";
    const corner = json(`data/corners/${slug}.json`) as CornerGeo;
    const crashes = json(`data/raw/${slug}/crashes.json`) as Row[];
    const vehicles = json(`data/raw/${slug}/vehicles.json`) as Row[];
    const want = json(`data/snapshots/${slug}/records.json`) as { date: string }[];
    const cut = "2020-01-01T00:00:00Z";
    const got = buildRecords(ADAPTERS[slug], corner, crashes, vehicles, Date.parse(cut));
    const before = want.filter((r) => r.date <= cut);
    expect(before.length).toBeGreaterThan(0);
    expect(got.flagged).toBe(want.length - before.length);
    expect(got.records).toEqual(before);
  });

  it("refuses a crash key twice and a vehicle id twice", () => {
    const corner = json("data/corners/nyc-atlantic-flatbush.json") as CornerGeo;
    const crashes = json("data/raw/nyc-atlantic-flatbush/crashes.json") as Row[];
    const vehicles = json("data/raw/nyc-atlantic-flatbush/vehicles.json") as Row[];
    const ad = ADAPTERS["nyc-atlantic-flatbush"];
    expect(() => buildRecords(ad, corner, [...crashes, crashes[0]], [], Date.now())).toThrow(
      ParseError,
    );
    expect(() => buildRecords(ad, corner, crashes, [...vehicles, vehicles[0]], Date.now())).toThrow(
      ParseError,
    );
  });
});

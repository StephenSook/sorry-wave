import { expect, it } from "vitest";
import {
  glyphs,
  timeAxis,
  monthSnap,
  dateZ,
  dayStart,
  HEIGHT,
  matchesKey,
  yearTicks,
} from "./glyphs";

it.each([
  [2025, [2020, 2021, 2022, 2023, 2024, 2025]],
  [2027, [2020, 2022, 2024, 2026, 2027]],
  [2030, [2020, 2022, 2024, 2026, 2028, 2030]],
  [2031, [2020, 2023, 2026, 2029, 2031]],
] as const)("labels the ends and spaces the years through %i", (last, years) => {
  const ticks = yearTicks({ start: Date.UTC(2020, 0), end: Date.UTC(last, 0) });
  expect(ticks.filter((tick) => tick.label).map((tick) => tick.year)).toEqual(years);
});

it("skips a year whose January falls before the window", () => {
  const ticks = yearTicks({ start: Date.UTC(2016, 6, 1), end: Date.UTC(2020, 0) });
  expect(ticks.map((tick) => tick.year)).toEqual([2017, 2018, 2019, 2020]);
  expect(ticks[0].label).toBe(true);
});

// Synthetic test data in local metres.
const corner = {
  sourceKind: "arrows",
  windowStart: "2020-01-01",
  windowEnd: "2020-12-31",
  legs: [{ legId: "west", bearingDeg: 270 }],
} as const;
const axis = timeAxis(corner, Date.UTC(2021, 0, 1));
const record = {
  _id: "test",
  x: 3,
  y: -5,
  date: "2020-07-02",
  movementKey: "west:RIGHT",
};

it("maps elapsed UTC time to z, including leap day, and clamps both ends", () => {
  expect(dateZ(axis, axis.start - 100)).toBe(0);
  expect(dateZ(axis, Date.UTC(2020, 6, 2))).toBeCloseTo(HEIGHT / 2);
  expect(dateZ(axis, axis.end + 100)).toBe(HEIGHT);
  expect(dateZ(timeAxis(corner, 0), Date.UTC(2020, 11, 31, 23, 59))).toBeCloseTo(HEIGHT);
});

it("preserves the spot and draws the arrow from the movement's leg", () => {
  expect(glyphs({ corner, records: [record] }, axis)).toMatchObject([
    { x: 3, y: -5, z: HEIGHT / 2, key: "west:RIGHT", bearing: 270, kind: "arrow" },
  ]);
});

it("matches the arrow's own movement and the crash's others, and never a dot", () => {
  const two = { ...record, otherMovements: ["west:LEFT"] };
  const [g] = glyphs({ corner, records: [two] }, axis);
  expect(g).toMatchObject({ key: "west:RIGHT", others: ["west:LEFT"], bearing: 270 });
  expect(["west:RIGHT", "west:LEFT", "west:U_TURN"].map((key) => matchesKey(g, key))).toEqual([
    true,
    true,
    false,
  ]);
  expect(matchesKey(g, undefined)).toBe(false);
  // A corner of dots stays dots, even for a row that carries movements.
  const [dot] = glyphs({ corner: { ...corner, sourceKind: "dots" }, records: [two] }, axis);
  expect(dot.kind).toBe("dot");
  for (const key of ["west:RIGHT", "west:LEFT", undefined])
    expect(matchesKey(dot, key)).toBe(false);
});

it.each([
  ["Georgia (no movement)", { _id: "ga", x: 3, y: -5, date: "2020-07-02" }],
  ["no key", { ...record, movementKey: undefined }],
  ["a leg the corner does not have", { ...record, movementKey: "east:RIGHT" }],
  ["a maneuver that is not drawn", { ...record, movementKey: "west:STOPPED" }],
  ["a key with no maneuver", { ...record, movementKey: "west" }],
  ["a key with no leg", { ...record, movementKey: ":RIGHT" }],
] as const)("draws a dot without direction for %s", (_, row) => {
  const [g] = glyphs({ corner, records: [row] }, axis);
  expect(g.kind).toBe("dot");
  expect(g.key).toBeUndefined();
  expect(g.bearing).toBeUndefined();
});

it("keeps a dots-only corner directionless even on older payloads", () => {
  expect(
    glyphs({ corner: { ...corner, sourceKind: "dots" }, records: [record] }, axis)[0].kind,
  ).toBe("dot");
});

it("drops hidden rows even if a payload contains them", () => {
  expect(glyphs({ corner, records: [record], rowsHidden: true }, axis)).toEqual([]);
});

it("snaps to the nearer UTC month across a year boundary without leaving the axis", () => {
  expect(monthSnap(axis, Date.UTC(2020, 11, 30))).toBe(axis.end);
  expect(monthSnap(axis, Date.UTC(2020, 1, 5))).toBe(Date.UTC(2020, 1, 1));
  expect(monthSnap(axis, axis.start - 1)).toBe(axis.start);
});

it("reads the server's local day and refuses dates that are not real days", () => {
  expect(dayStart("2020-07-02")).toBe(Date.UTC(2020, 6, 2));
  expect(dayStart("2021-02-31")).toBeNull();
  expect(dayStart("2021-2-3")).toBeNull();
  expect(dayStart("2020-07-02T21:03:00Z")).toBeNull();
});

it("skips a record whose day cannot be read instead of drawing it at a wrong height", () => {
  const rows = glyphs({ corner, records: [record, { ...record, _id: "bad", date: "bad" }] }, axis);
  expect(rows.map((g) => g.id)).toEqual(["test"]);
  expect(rows[0].occurredAt).toBe(Date.UTC(2020, 6, 2));
});

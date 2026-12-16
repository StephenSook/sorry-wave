import { expect, it } from "vitest";
import { glyphs, timeAxis, monthSnap, dateZ, HEIGHT } from "./glyphs";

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
  occurredAt: Date.UTC(2020, 6, 2),
  vehicles: [{ leg: "west", maneuver: "RIGHT" }],
  movementKey: "west:RIGHT",
};

it("maps elapsed UTC time to z, including leap day, and clamps both ends", () => {
  expect(dateZ(axis, axis.start - 100)).toBe(0);
  expect(dateZ(axis, record.occurredAt)).toBeCloseTo(HEIGHT / 2);
  expect(dateZ(axis, axis.end + 100)).toBe(HEIGHT);
  expect(dateZ(timeAxis(corner, 0), Date.UTC(2020, 11, 31, 23, 59))).toBeCloseTo(HEIGHT);
});

it("preserves the spot and uses only a matching placed vehicle", () => {
  expect(glyphs({ corner, records: [record] }, axis)).toMatchObject([
    { x: 3, y: -5, z: HEIGHT / 2, key: "west:RIGHT", bearing: 270, kind: "arrow" },
  ]);
});

it.each([
  ["Georgia", { ...record, source: "gdot" }],
  ["no vehicles", { ...record, vehicles: undefined }],
  ["empty vehicles", { ...record, vehicles: [] }],
  ["no key", { ...record, movementKey: undefined }],
  ["disagreement", { ...record, movementKey: "west:LEFT" }],
  ["unplaced", { ...record, vehicles: [{ leg: null, maneuver: "RIGHT" }] }],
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

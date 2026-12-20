// Counting crash records by movement with the committed kernel, on the committed snapshots of the
// two corners whose records carry movements (data/snapshots/*/records.json, real City of Chicago
// and NYC rows). The kernel's count for every key is checked against a plain recount of the same
// file, written here without the kernel and without the app's own rule.

import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { RECORD_BYTES, SorryKernel } from "../src/kernel/api";
import {
  countSameMovements,
  movedThatWay,
  movementFieldsOf,
  splitMovementKey,
  toKernelRecords,
  type MovementRecord,
} from "../src/kernel/movements";

interface SnapshotRow {
  x: number;
  y: number;
  vehicles: { leg: string | null; maneuver: string }[];
}

let module: WebAssembly.Module;

async function freshKernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(module, {}));
}

beforeAll(async () => {
  module = await WebAssembly.compile(
    await readFile(new URL("../convex/kernel/sorry_kernel.wasm", import.meta.url)),
  );
});

async function committed(slug: string) {
  const read = async (path: string) =>
    JSON.parse(await readFile(new URL(`../data/${path}`, import.meta.url), "utf8")) as unknown;
  const { legs } = (await read(`corners/${slug}.json`)) as {
    legs: { legId: string; bearingDeg: number }[];
  };
  const rows = (await read(`snapshots/${slug}/records.json`)) as SnapshotRow[];
  return {
    legs: legs.map(({ legId, bearingDeg }) => ({ legId, bearingDeg })),
    rows,
    records: rows.map((r): MovementRecord => ({ x: r.x, y: r.y, ...movementFieldsOf(r.vehicles) })),
  };
}

const MANEUVERS = ["STRAIGHT", "LEFT", "RIGHT", "U_TURN"];

/**
 * Crashes on file per movement, counted from the committed files by a separate script on
 * 2026-12-20: a crash counts once under each way one of its vehicles moved. In the order of the corner's legs, then
 * STRAIGHT, LEFT, RIGHT, U_TURN.
 */
const ON_FILE: Record<string, { rows: number; counts: Record<string, number[]> }> = {
  "chi-halsted-roosevelt": {
    rows: 384,
    counts: {
      "roosevelt-e": [41, 11, 2, 1],
      "halsted-s": [52, 14, 13, 0],
      "roosevelt-w": [100, 9, 10, 0],
      "halsted-n": [86, 14, 4, 1],
    },
  },
  "nyc-atlantic-flatbush": {
    rows: 674,
    counts: {
      "atlantic-se": [87, 0, 15, 1],
      "flatbush-se": [78, 3, 15, 0],
      "atlantic-nw": [72, 3, 13, 0],
      "flatbush-nw": [85, 1, 3, 1],
    },
  },
};

describe.each(Object.entries(ON_FILE))("countSameMovements on %s", (slug, want) => {
  it("counts a crash under every way one of its vehicles moved", async () => {
    const { legs, rows, records } = await committed(slug);
    expect(records).toHaveLength(want.rows);
    expect(legs.map((l) => l.legId).sort()).toEqual(Object.keys(want.counts).sort());
    for (const { legId } of legs) {
      const keys = MANEUVERS.map((m) => `${legId}:${m}`);
      const recount = MANEUVERS.map(
        (m) =>
          rows.filter((r) => r.vehicles.some((v) => v.leg === legId && v.maneuver === m)).length,
      );
      expect(recount, legId).toEqual(want.counts[legId]);
      expect(countSameMovements(await freshKernel(), legs, records, keys), legId).toEqual(recount);
      // The page lights the same crashes it counts.
      expect(
        keys.map((key) => records.filter((r) => movedThatWay(r, key)).length),
        legId,
      ).toEqual(recount);
    }
  });

  it("counts 0 for a leg the corner does not have and for a maneuver that is not a turn", async () => {
    const { legs, records } = await committed(slug);
    const counts = countSameMovements(await freshKernel(), legs, records, [
      "frey-nw:LEFT",
      `${legs[0]!.legId}:STOPPED`,
      "no-colon",
    ]);
    expect(counts).toEqual([0, 0, 0]);
  });
});

it("counts every crash when a corner holds more movements than the kernel takes at once", async () => {
  const kernel = await freshKernel();
  const atOnce = Math.floor(kernel.bufferBytes / RECORD_BYTES);
  const legs = [
    { legId: "a-n", bearingDeg: 0 },
    { legId: "b-e", bearingDeg: 90 },
  ];
  // Two movements a crash: one crash past a full load, so the last crash is split across loads.
  const crashes = Math.ceil(atOnce / 2);
  expect(crashes * 2).toBeGreaterThan(atOnce);
  const record = { x: 0, y: 0, movementKey: "a-n:LEFT", otherMovements: ["b-e:RIGHT"] };
  const records = Array.from({ length: crashes }, () => record);
  const keys = ["a-n:LEFT", "b-e:RIGHT", "b-e:LEFT"];
  expect(countSameMovements(kernel, legs, records, keys)).toEqual([crashes, crashes, 0]);
});

it("counts 0 everywhere at a corner with no records", async () => {
  const legs = [{ legId: "a-n", bearingDeg: 0 }];
  expect(countSameMovements(await freshKernel(), legs, [], ["a-n:LEFT"])).toEqual([0]);
});

describe("movementFieldsOf", () => {
  const v = (leg: string | null, maneuver: string) => ({ leg, maneuver });

  it("draws the first vehicle that moved and keeps each other way once, in vehicle order", () => {
    expect(
      movementFieldsOf([
        v("a-n", "STOPPED"),
        v(null, "LEFT"),
        v("a-n", "STRAIGHT"),
        v("b-e", "RIGHT"),
        v("a-n", "STRAIGHT"),
        v("b-e", "LEFT"),
        v("b-e", "RIGHT"),
      ]),
    ).toEqual({ movementKey: "a-n:STRAIGHT", otherMovements: ["b-e:RIGHT", "b-e:LEFT"] });
  });

  it("gives no other movements when the vehicles moved one way, and nothing when none moved", () => {
    expect(movementFieldsOf([v("a-n", "LEFT"), v("a-n", "LEFT")])).toEqual({
      movementKey: "a-n:LEFT",
    });
    expect(movementFieldsOf([v("a-n", "PARKED"), v(null, "LEFT")])).toEqual({});
    expect(movementFieldsOf([])).toEqual({});
  });
});

describe("movedThatWay", () => {
  it("reads the drawn movement and the others, and never matches a record with none", () => {
    const record = { movementKey: "a-n:STRAIGHT", otherMovements: ["b-e:RIGHT"] };
    expect(movedThatWay(record, "a-n:STRAIGHT")).toBe(true);
    expect(movedThatWay(record, "b-e:RIGHT")).toBe(true);
    expect(movedThatWay(record, "b-e:LEFT")).toBe(false);
    expect(movedThatWay({}, "b-e:LEFT")).toBe(false);
  });
});

describe("toKernelRecords", () => {
  it("keeps a record with no movement, an unknown leg or a non-turn as a point that matches nothing", () => {
    const ids = ["roosevelt-e", "halsted-s"];
    expect(
      toKernelRecords(ids, [
        { x: 1, y: 2 },
        { x: 1, y: 2, movementKey: "frey-nw:LEFT" },
        { x: 1, y: 2, movementKey: "halsted-s:PARKED" },
        { x: 1, y: 2, movementKey: "halsted-s:RIGHT" },
      ]).map((r) => [r.fromLeg, r.turn]),
    ).toEqual([
      [-1, 255],
      [-1, 255],
      [-1, 255],
      [1, 2],
    ]);
  });

  it("gives a crash one point for each way its vehicles moved", () => {
    expect(
      toKernelRecords(
        ["a-n", "b-e"],
        [{ x: 1, y: 2, movementKey: "a-n:STRAIGHT", otherMovements: ["b-e:LEFT", "c-w:LEFT"] }],
      ).map((r) => [r.x, r.y, r.fromLeg, r.turn]),
    ).toEqual([
      [1, 2, 0, 0],
      [1, 2, 1, 1],
      [1, 2, -1, 255],
    ]);
  });

  it("does not read a maneuver from the object prototype", () => {
    expect(toKernelRecords(["a-n"], [{ x: 0, y: 0, movementKey: "a-n:toString" }])[0].turn).toBe(
      255,
    );
  });
});

describe("splitMovementKey", () => {
  it("splits on the last colon and refuses a key without one", () => {
    expect(splitMovementKey("barrett-lakes-se:LEFT")).toEqual({
      legId: "barrett-lakes-se",
      maneuver: "LEFT",
    });
    expect(splitMovementKey("LEFT")).toBeNull();
    expect(splitMovementKey(":LEFT")).toBeNull();
    expect(splitMovementKey("a-n:")).toBeNull();
  });
});

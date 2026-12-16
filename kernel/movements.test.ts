// Counting crash records by movement with the committed kernel, on the committed judge-door
// snapshot (data/snapshots/chi-halsted-roosevelt/records.json, real City of Chicago rows).
// The kernel's count for every key is checked against a plain TypeScript recount of the same
// file, written here without the kernel.

import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { SorryKernel } from "../src/kernel/api";
import {
  countSameMovements,
  splitMovementKey,
  toKernelRecords,
  type MovementRecord,
} from "../src/kernel/movements";

const SLUG = "chi-halsted-roosevelt";

interface SnapshotRow {
  x: number;
  y: number;
  vehicles: { leg: string | null; maneuver: string }[];
}

let module: WebAssembly.Module;
let legs: { legId: string; bearingDeg: number }[];
let records: MovementRecord[];

async function freshKernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(module, {}));
}

/** convex/seed.ts's rule, restated: the first placed vehicle that turned or went straight. */
function movementKeyOf(row: SnapshotRow): string | undefined {
  const turns = new Set(["STRAIGHT", "LEFT", "RIGHT", "U_TURN"]);
  const v = row.vehicles.find((x) => x.leg !== null && turns.has(x.maneuver));
  return v === undefined ? undefined : `${v.leg}:${v.maneuver}`;
}

beforeAll(async () => {
  module = await WebAssembly.compile(
    await readFile(new URL("../convex/kernel/sorry_kernel.wasm", import.meta.url)),
  );
  const corner = JSON.parse(
    await readFile(new URL(`../data/corners/${SLUG}.json`, import.meta.url), "utf8"),
  ) as { legs: { legId: string; bearingDeg: number }[] };
  legs = corner.legs.map(({ legId, bearingDeg }) => ({ legId, bearingDeg }));
  const rows = JSON.parse(
    await readFile(new URL(`../data/snapshots/${SLUG}/records.json`, import.meta.url), "utf8"),
  ) as SnapshotRow[];
  records = rows.map((r) => {
    const key = movementKeyOf(r);
    return key === undefined ? { x: r.x, y: r.y } : { x: r.x, y: r.y, movementKey: key };
  });
});

describe("countSameMovements on the judge-door snapshot", () => {
  it("loads all 384 rows", () => {
    expect(records).toHaveLength(384);
  });

  it("gives the plain recount for every leg and turn at the corner", async () => {
    const keys = legs.flatMap((l) =>
      ["STRAIGHT", "LEFT", "RIGHT", "U_TURN"].map((m) => `${l.legId}:${m}`),
    );
    const recount = keys.map((k) => records.filter((r) => r.movementKey === k).length);
    expect(countSameMovements(await freshKernel(), legs, records, keys)).toEqual(recount);
    // Not vacuous: most rows carry a movement, and the counts add up to them.
    const withKey = records.filter((r) => r.movementKey !== undefined).length;
    expect(withKey).toBeGreaterThan(100);
    expect(recount.reduce((a, b) => a + b, 0)).toBe(withKey);
  });

  it("counts 0 for a leg the corner does not have and for a maneuver that is not a turn", async () => {
    const counts = countSameMovements(await freshKernel(), legs, records, [
      "frey-nw:LEFT",
      "roosevelt-w:STOPPED",
      "no-colon",
    ]);
    expect(counts).toEqual([0, 0, 0]);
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

// Calls the committed kernel .wasm file from Node: the same bytes the browser and Convex
// load. Checks the artifact itself (no imports, the exports, the recorded hash), the known
// answers, the synthetic fixture against a plain TypeScript count, a no-trap fuzz, and both
// paths of the browser loader.

import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import {
  EXPORT_NAMES,
  KEY_INVALID,
  MAX_LEGS,
  SorryKernel,
  TURN,
  TURN_INVALID,
  UNPLACED,
  sha256Hex,
  type KernelRecord,
} from "../src/kernel/api";
import { KERNEL_BYTES, KERNEL_SHA256 } from "../src/kernel/artifact";
import {
  FIXTURE_LEGS,
  FIXTURE_RADIUS_M,
  fixtureKeys,
  fixtureRecords,
  runFixture,
} from "../src/kernel/fixture";
import { loadKernel } from "../src/kernel/load";

const wasmUrl = new URL("../convex/kernel/sorry_kernel.wasm", import.meta.url);
const shaUrl = new URL("../convex/kernel/sorry_kernel.wasm.sha256", import.meta.url);

let bytes: ArrayBuffer;
let module: WebAssembly.Module;

async function freshKernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(module, {}));
}

beforeAll(async () => {
  const file = await readFile(wasmUrl);
  bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  module = await WebAssembly.compile(bytes);
});

describe("the artifact", () => {
  it("imports nothing and exports exactly the kernel API", () => {
    expect(WebAssembly.Module.imports(module)).toEqual([]);
    const names = WebAssembly.Module.exports(module).map((e) => e.name);
    expect([...names].sort()).toEqual([...EXPORT_NAMES].sort());
  });

  it("matches the hash in the .sha256 file and in src/kernel/artifact.ts", async () => {
    const recorded = (await readFile(shaUrl, "utf8")).split(/\s+/)[0];
    const actual = await sha256Hex(bytes);
    expect(actual).toBe(recorded);
    expect(actual).toBe(KERNEL_SHA256);
    expect(bytes.byteLength).toBe(KERNEL_BYTES);
  });

  it("stays under the 64 KB budget", () => {
    expect(bytes.byteLength).toBeLessThan(64 * 1024);
  });
});

describe("known answers", () => {
  it("projects one degree to the plan's metre constants at lat0 = 0", async () => {
    const k = await freshKernel();
    k.setOrigin(0, 0);
    const { x, y } = k.toLocal(1, 1);
    expect(Math.abs(x - 111_320) / 111_320).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(y - 110_540) / 110_540).toBeLessThanOrEqual(1e-6);
  });

  it("projects to NaN, x and y alike, for a non-finite origin or point", async () => {
    const k = await freshKernel();
    k.setOrigin(0, Infinity);
    expect(k.toLocal(1, 1)).toEqual({ x: Number.NaN, y: Number.NaN });
    k.setOrigin(33.9, -84.5);
    expect(k.toLocal(Number.NaN, -84.4)).toEqual({ x: Number.NaN, y: Number.NaN });
    expect(k.toLocal(34, -Infinity)).toEqual({ x: Number.NaN, y: Number.NaN });
    const ok = k.toLocal(34, -84.4);
    expect(Number.isFinite(ok.x) && Number.isFinite(ok.y)).toBe(true);
  });

  it("measures compass bearings, 0 north and clockwise", async () => {
    const k = await freshKernel();
    expect(k.bearing(0, 0, 0, 1)).toBe(0);
    expect(k.bearing(0, 0, 1, 0)).toBe(90);
    expect(k.bearing(0, 0, 0, -1)).toBe(180);
    expect(k.bearing(0, 0, -1, 0)).toBe(270);
    expect(k.bearing(Number.NaN, 0, 0, 1)).toBeNaN();
    // Equal points are 0 (toBe is Object.is, so -0 or 180 would fail), even with -0.
    expect(k.bearing(0, 0, 0, -0)).toBe(0);
    expect(k.bearing(3, 4, 3, 4)).toBe(0);
  });

  // Legs 118, 295, 149, 334 (indices 0 to 3). The approach leg is the leg whose outward
  // bearing is nearest heading + 180; unplaced when more than 45 degrees off, or ahead of
  // the runner-up by less than 15.
  it("places headings on the plan's skewed corner", async () => {
    const k = await freshKernel();
    expect(k.loadLegs([118, 295, 149, 334])).toBe(4);
    // 298 + 180 = 478 = 118 (mod 360). 118 is 0 off, 149 is 31 off: margin 31.
    expect(k.legForHeading(298)).toBe(0);
    // 329 + 180 = 149. 149 is 0 off, 118 is 31 off: margin 31.
    expect(k.legForHeading(329)).toBe(2);
    // 40 + 180 = 220. Nearest is 149 at 71 off: more than 45.
    expect(k.legForHeading(40)).toBe(UNPLACED);
    // 134.5 + 180 = 314.5. 295 and 334 are both 19.5 off: margin 0.
    expect(k.legForHeading(134.5)).toBe(UNPLACED);
  });

  it("reduces a huge heading first and compares angles in exact tenths", async () => {
    const k = await freshKernel();
    // 2^32 mod 360 = 256, so the target is 76. In f32, 2^32 + 180 lost the 180.
    k.loadLegs([76, 256]);
    expect(k.legForHeading(4_294_967_296)).toBe(0);
    // Exactly 45.0 off the 135 leg is allowed and 45.1 is not.
    k.loadLegs([135]);
    expect(k.legForHeading(0)).toBe(0);
    expect(k.legForHeading(0.1)).toBe(UNPLACED);
    // The review's margin case: 16.3 - 1.3 is exactly 15.0 in tenths, so leg 0.
    k.loadLegs([1.3, 16.3]);
    expect(k.legForHeading(180)).toBe(0);
  });

  it("classifies turns on a four-way corner, with U_TURN on the same leg", async () => {
    const k = await freshKernel();
    k.loadLegs([0, 90, 180, 270]);
    expect(k.classifyTurn(2, 0)).toBe(TURN.STRAIGHT);
    expect(k.classifyTurn(2, 1)).toBe(TURN.RIGHT);
    expect(k.classifyTurn(2, 3)).toBe(TURN.LEFT);
    for (let i = 0; i < 4; i++) expect(k.classifyTurn(i, i)).toBe(TURN.U_TURN);
    expect(k.classifyTurn(0, 9)).toBe(TURN_INVALID);
  });

  it("finds LEFT, STRAIGHT and RIGHT on a skewed corner", async () => {
    const k = await freshKernel();
    // nyc-atlantic-flatbush: atlantic-se, flatbush-se, atlantic-nw, flatbush-nw.
    k.loadLegs([117.0, 151.2, 296.8, 332.8]);
    expect([3, 0, 1].map((to) => k.classifyTurn(2, to))).toEqual([
      TURN.LEFT,
      TURN.STRAIGHT,
      TURN.RIGHT,
    ]);
    expect(k.snapMovement(2, TURN.LEFT)).toBe(3);
    expect(k.snapMovement(2, TURN.RIGHT)).toBe(1);
  });

  it("mirrors LEFT and RIGHT when the legs swap", async () => {
    const k = await freshKernel();
    k.loadLegs([12, 101, 187, 263, 330]);
    const mirror = (t: number) => (t === TURN.LEFT ? TURN.RIGHT : t === TURN.RIGHT ? TURN.LEFT : t);
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        if (i !== j) expect(k.classifyTurn(j, i)).toBe(mirror(k.classifyTurn(i, j)));
      }
    }
  });

  it("snaps a turn to its exit leg, and to UNPLACED when there is no exit", async () => {
    const k = await freshKernel();
    k.loadLegs([0, 90, 180]); // a tee: no west leg
    expect(k.snapMovement(2, TURN.STRAIGHT)).toBe(0);
    expect(k.snapMovement(2, TURN.RIGHT)).toBe(1);
    expect(k.snapMovement(2, TURN.LEFT)).toBe(UNPLACED);
    expect(k.snapMovement(2, TURN.U_TURN)).toBe(2);
  });

  it("refuses records whose fields would wrap, and stores every non-turn as 255", async () => {
    const k = await freshKernel();
    const straightFrom2 = k.movementKey(2, TURN.STRAIGHT);
    const base: KernelRecord = { x: 0, y: 0, fromLeg: 2, turn: TURN.STRAIGHT, flags: 0 };
    // Turn 256 is not a turn. Written as a byte it wrapped to 0 and counted as STRAIGHT.
    expect(k.loadRecords([{ ...base, turn: 256 }])).toBe(1);
    expect(k.countSameMovement(straightFrom2)).toBe(0);
    expect(k.loadRecords([{ ...base, turn: 7 }])).toBe(1);
    expect(k.countSameMovement(straightFrom2)).toBe(0);
    expect(k.loadRecords([base])).toBe(1);
    expect(k.countSameMovement(straightFrom2)).toBe(1);
    const bad: Partial<KernelRecord>[] = [
      { fromLeg: 258 }, // wrapped to 2 in an i8
      { fromLeg: -2 },
      { fromLeg: MAX_LEGS },
      { fromLeg: 1.5 },
      { fromLeg: Number.NaN },
      { turn: Number.NaN },
      { turn: -1 },
      { turn: 0.5 },
      { turn: Infinity },
      { flags: 65_536 },
      { flags: -1 },
      { flags: 0.5 },
    ];
    for (const fields of bad) {
      expect(k.loadRecords([base, { ...base, ...fields }]), JSON.stringify(fields)).toBe(-1);
    }
    // A refused load keeps the records loaded before it.
    expect(k.countSameMovement(straightFrom2)).toBe(1);
    expect(
      k.loadRecords([
        { ...base, fromLeg: -1 },
        { ...base, fromLeg: MAX_LEGS - 1 },
      ]),
    ).toBe(2);
  });

  it("refuses integer arguments that would wrap when passed to the kernel", async () => {
    const k = await freshKernel();
    runFixture(k); // loads records for the key checks, then legs are replaced below
    k.loadLegs([0, 90, 180, 270]);
    // JS-to-wasm conversion turns NaN into 0 and wraps 2^32 + 3 to 3, so each of these
    // used to reach a real leg, turn or key.
    expect(k.classifyTurn(Number.NaN, 0)).toBe(TURN_INVALID);
    expect(k.classifyTurn(0, 2 ** 32)).toBe(TURN_INVALID);
    expect(k.classifyTurn(0.5, 1)).toBe(TURN_INVALID);
    expect(k.snapMovement(Number.NaN, TURN.U_TURN)).toBe(UNPLACED);
    expect(k.snapMovement(2, 2 ** 32 + TURN.STRAIGHT)).toBe(UNPLACED);
    expect(k.snapMovement(2, 0.5)).toBe(UNPLACED);
    expect(k.movementKey(2, Number.NaN)).toBe(KEY_INVALID);
    expect(k.movementKey(2 ** 32 + 2, TURN.LEFT)).toBe(KEY_INVALID);
    expect(k.movementKey(2.5, TURN.LEFT)).toBe(KEY_INVALID);
    expect(k.arcPath(2, 1, 2, 4_294_967_299)).toHaveLength(0);
    expect(k.arcPath(2, 1, 2, 3.5)).toHaveLength(0);
    expect(k.arcPath(Number.NaN, 1, 2, 3)).toHaveLength(0);
    const key = k.movementKey(0, TURN.STRAIGHT);
    expect(k.countSameMovement(key)).toBeGreaterThan(0);
    for (const wraps of [key + 2 ** 32, key + 0.5, Number.NaN, -1, 0x1_0000]) {
      expect(k.countSameMovement(wraps), String(wraps)).toBe(0);
      expect(k.matchSameMovement(wraps), String(wraps)).toHaveLength(0);
      expect(k.pileLayout(wraps, 1.5), String(wraps)).toHaveLength(0);
    }
    // The same calls with in-range integers still answer.
    expect(k.classifyTurn(2, 0)).toBe(TURN.STRAIGHT);
    expect(k.snapMovement(2, TURN.STRAIGHT)).toBe(0);
    expect(k.arcPath(2, 1, 2, 3)).toHaveLength(6);
    expect(k.matchSameMovement(key).length).toBe(k.countSameMovement(key));
  });

  it("packs movement keys as fromLeg << 8 | turn", async () => {
    const k = await freshKernel();
    expect(k.movementKey(3, TURN.RIGHT)).toBe(0x302);
    expect(k.movementKey(-1, TURN.STRAIGHT)).toBe(KEY_INVALID);
    expect(k.movementKey(0, 4)).toBe(KEY_INVALID);
  });

  it("draws an arrow path from the approach lane to the exit lane", async () => {
    const k = await freshKernel();
    k.loadLegs([0, 90, 180, 270]);
    // South leg to east leg, 2 m right of travel: (2, -30) to (30, -2), control point
    // (2, -2), so the midpoint is 0.25 * start + 0.5 * control + 0.25 * end = (9, -9).
    const path = Array.from(k.arcPath(2, 1, 2, 3));
    const want = [2, -30, 9, -9, 30, -2];
    expect(path).toHaveLength(want.length);
    path.forEach((value, i) => expect(value).toBeCloseTo(want[i], 3));
    expect(k.arcPath(2, 1, Number.NaN, 3)).toHaveLength(0);
  });
});

describe("the synthetic fixture", () => {
  it("matches a plain TypeScript count for every movement key", async () => {
    const records = fixtureRecords();
    const run = runFixture(await freshKernel());
    const bruteForce = fixtureKeys().map(
      (key) =>
        records.filter((r) => r.fromLeg >= 0 && r.turn <= 3 && ((r.fromLeg << 8) | r.turn) === key)
          .length,
    );
    expect(run.records).toBe(records.length);
    expect(run.countsByKey).toEqual(bruteForce);
    // Not vacuous: 4 legs times 4 turns, all distinct (Math.min of an empty list is
    // Infinity, which would pass the check below), and records on every key.
    const keys = fixtureKeys();
    expect(keys).toHaveLength(16);
    expect(new Set(keys).size).toBe(keys.length);
    expect(bruteForce).toHaveLength(16);
    expect(Math.min(...bruteForce)).toBeGreaterThan(0);
  });

  it("keeps every fixture point within 40 m", async () => {
    const run = runFixture(await freshKernel());
    expect(FIXTURE_RADIUS_M).toBeLessThan(40);
    expect(run.withinRadius40).toBe(run.records);
  });

  it("matches the same indices as a plain filter, and lays out one pile point per match", async () => {
    const k = await freshKernel();
    runFixture(k);
    const records = fixtureRecords();
    for (const key of fixtureKeys()) {
      const want = records.flatMap((r, i) =>
        r.fromLeg >= 0 && r.turn <= 3 && ((r.fromLeg << 8) | r.turn) === key ? [i] : [],
      );
      expect(Array.from(k.matchSameMovement(key))).toEqual(want);
      expect(k.pileLayout(key, 1.5)).toHaveLength(want.length * 2);
    }
    expect(FIXTURE_LEGS).toHaveLength(4);
  });
});

describe("no export traps", () => {
  // A trap surfaces in JS as a thrown WebAssembly.RuntimeError, failing this test.
  it("survives 5,000 rounds of arbitrary arguments", async () => {
    const k = await freshKernel();
    let seed = 0x5eed_2026;
    const rand = () => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed / 4_294_967_296;
    };
    const specials = [0, -0, 1, -1, 45, 180, 360, 1e9, -1e9, Infinity, -Infinity, Number.NaN];
    const num = () =>
      rand() < 0.3 ? specials[Math.floor(rand() * specials.length)] : (rand() - 0.5) * 2000;
    const int = () => Math.floor((rand() - 0.5) * 2 ** 33);
    let loadedFits = 0;
    for (let i = 0; i < 5000; i++) {
      k.setOrigin(num(), num());
      k.toLocal(num(), num());
      k.bearing(num(), num(), num(), num());
      k.loadLegs(Array.from({ length: Math.floor(rand() * 40) }, num));
      k.legForHeading(num());
      k.classifyTurn(int(), int());
      k.classifyTurn(int() & 7, int() & 7);
      k.snapMovement(int(), int());
      k.snapMovement(int() & 7, int() & 3);
      const key = k.movementKey(int() & 7, int() & 3);
      k.arcPath(int() & 7, int() & 7, num(), int() & 0x3fff);
      // Half the loads are arbitrary (mostly refused), half fit the record layout, so the
      // kernel's record loader still sees real loads.
      const fits = rand() < 0.5;
      const records = Array.from({ length: Math.floor(rand() * 20) }, () => ({
        x: num(),
        y: num(),
        fromLeg: fits ? Math.floor(rand() * (MAX_LEGS + 1)) - 1 : int(),
        turn: fits ? Math.floor(rand() * 300) : int(),
        flags: fits ? Math.floor(rand() * 65_536) : int(),
      }));
      const loaded = k.loadRecords(records);
      if (fits) loadedFits += loaded === records.length ? 1 : 0;
      k.withinRadius(num(), num(), num());
      k.countSameMovement(key);
      k.countSameMovement(int());
      k.matchSameMovement(int());
      k.pileLayout(key, num());
      k.pileLayout(int(), num());
    }
    expect(k.abiVersion).toBe(1);
    // Not vacuous: well over a thousand loads of fitting records reached the kernel.
    expect(loadedFits).toBeGreaterThan(2000);
  });
});

describe("the browser loader", () => {
  const serve = (contentType: string, body: ArrayBuffer) => () =>
    Promise.resolve(new Response(body, { headers: { "content-type": contentType } }));

  it("streams when the server sends application/wasm", async () => {
    const loaded = await loadKernel({
      url: "kernel.wasm",
      fetch: serve("application/wasm", bytes),
    });
    expect(loaded.via).toBe("streaming");
    expect(loaded.sha256).toBe(KERNEL_SHA256);
    expect(loaded.kernelHash).toBe(loaded.sha256);
    expect(loaded.kernel.abiVersion).toBe(1);
  });

  it("falls back to instantiate on a wrong MIME type", async () => {
    const loaded = await loadKernel({ url: "kernel.wasm", fetch: serve("text/plain", bytes) });
    expect(loaded.via).toBe("arrayBuffer");
    expect(loaded.sha256).toBe(KERNEL_SHA256);
  });

  it("rejects bytes that are not the recorded kernel", async () => {
    const other = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]).buffer;
    await expect(
      loadKernel({ url: "kernel.wasm", fetch: serve("application/wasm", other) }),
    ).rejects.toThrow(/does not match the recorded/);
  });

  it("rejects an HTTP error", async () => {
    const notFound = () => Promise.resolve(new Response("nope", { status: 404 }));
    await expect(loadKernel({ url: "kernel.wasm", fetch: notFound })).rejects.toThrow(/HTTP 404/);
  });
});

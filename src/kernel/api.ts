// Typed wrappers over the geometry kernel's wasm exports (kernel/src/lib.rs).
//
// Framework-free on purpose: the browser loader (src/kernel/load.ts), the Convex function
// (convex/kernel.ts) and the tests all wrap the same instance with this one class, so the
// two runtimes cannot drift apart in how they call the kernel.

export const ABI_VERSION = 1;

/** Turn classes, as `sw_classify_turn` returns them. */
export const TURN = { STRAIGHT: 0, LEFT: 1, RIGHT: 2, U_TURN: 3 } as const;
export type Turn = (typeof TURN)[keyof typeof TURN];

/** Returned by `legForHeading` and `snapMovement` when there is no leg. */
export const UNPLACED = -1;
/** Returned by `classifyTurn` for an out-of-range leg. */
export const TURN_INVALID = 255;
/** Returned by `movementKey` when the leg and turn cannot form a key. */
export const KEY_INVALID = 0xffff_ffff;
/** The one byte `loadRecords` stores for every record that is not one of the four turns. */
export const NON_TURN = 255;
/** Size of one record in the kernel's buffer: x f32, y f32, from_leg i8, turn u8, flags u16. */
export const RECORD_BYTES = 12;
/** Most legs one corner can load (kernel MAX_LEGS). */
export const MAX_LEGS = 32;

/**
 * One movement record in local metres around the corner centre. `loadRecords` checks the
 * integer fields before writing them as bytes, so no value can wrap into another one.
 */
export interface KernelRecord {
  x: number;
  y: number;
  /** Approach leg index, an integer in 0 to `MAX_LEGS` - 1, or -1 when not placed on a leg. */
  fromLeg: number;
  /**
   * A `TURN` value, or any larger non-negative integer for a record that is not a turn
   * (stopped, backing and so on). Every non-turn value is stored as the one byte `NON_TURN`.
   */
  turn: number;
  /** An integer in 0 to 65535. Carried for the caller; the kernel does not read it. */
  flags: number;
}

// The kernel's integer parameters are i32 and u32. JS-to-wasm conversion turns NaN into 0
// and wraps everything else modulo 2^32, so a bad argument would quietly become a real leg,
// turn or key. Every integer argument is checked here first, and a refused call returns the
// method's documented sentinel without calling the kernel.

/** An integer leg index the kernel can hold. */
function isLeg(i: number): boolean {
  return Number.isInteger(i) && i >= 0 && i < MAX_LEGS;
}

/** One of the four `TURN` values. */
function isTurn(t: number): boolean {
  return Number.isInteger(t) && t >= 0 && t <= TURN.U_TURN;
}

/** A movement key `movementKey` can return: `fromLeg << 8 | turn`, fromLeg 0 to 255. */
function isKey(key: number): boolean {
  return Number.isInteger(key) && key >= 0 && key <= 0xffff && (key & 0xff) <= TURN.U_TURN;
}

/** Whether the record's integer fields fit the 12-byte layout without wrapping. */
function recordFits(r: KernelRecord): boolean {
  return (
    Number.isInteger(r.fromLeg) &&
    r.fromLeg >= -1 &&
    r.fromLeg < MAX_LEGS &&
    Number.isInteger(r.turn) &&
    r.turn >= 0 &&
    Number.isInteger(r.flags) &&
    r.flags >= 0 &&
    r.flags <= 0xffff
  );
}

interface KernelExports {
  memory: WebAssembly.Memory;
  sw_abi_version(): number;
  sw_buf_ptr(): number;
  sw_buf_cap(): number;
  sw_set_origin(lat0: number, lon0: number): void;
  sw_to_local_x(lon: number): number;
  sw_to_local_y(lat: number): number;
  sw_bearing(x0: number, y0: number, x1: number, y1: number): number;
  sw_legs_load(n: number): number;
  sw_leg_for_heading(headingDeg: number): number;
  sw_classify_turn(fromLeg: number, toLeg: number): number;
  sw_snap_movement(fromLeg: number, turn: number): number;
  sw_movement_key(fromLeg: number, turn: number): number;
  sw_arc_path(fromLeg: number, toLeg: number, laneOffsetM: number, nPts: number): number;
  sw_records_load(n: number): number;
  sw_within_radius(x: number, y: number, rM: number): number;
  sw_count_same_movement(key: number): number;
  sw_match_same_movement(key: number): number;
  sw_pile_layout(key: number, spacingM: number): number;
}

/** Every function the kernel exports, plus `memory`. */
export const EXPORT_NAMES = [
  "memory",
  "sw_abi_version",
  "sw_buf_ptr",
  "sw_buf_cap",
  "sw_set_origin",
  "sw_to_local_x",
  "sw_to_local_y",
  "sw_bearing",
  "sw_legs_load",
  "sw_leg_for_heading",
  "sw_classify_turn",
  "sw_snap_movement",
  "sw_movement_key",
  "sw_arc_path",
  "sw_records_load",
  "sw_within_radius",
  "sw_count_same_movement",
  "sw_match_same_movement",
  "sw_pile_layout",
] as const satisfies readonly (keyof KernelExports)[];

/**
 * One kernel instance. Not safe to share between concurrent callers: the kernel keeps one
 * set of legs and records, and every call reuses one scratch buffer.
 */
export class SorryKernel {
  readonly #e: KernelExports;

  constructor(instance: WebAssembly.Instance) {
    const exports = instance.exports as Record<string, unknown>;
    // typeof and "in" checks, not instanceof: the instance can come from another realm
    // (the Convex runtime, a test VM), where instanceof against this realm's classes fails.
    for (const name of EXPORT_NAMES) {
      const value = exports[name];
      const ok =
        name === "memory"
          ? typeof value === "object" && value !== null && "buffer" in value
          : typeof value === "function";
      if (!ok) throw new Error(`kernel export ${name} is missing or has the wrong type`);
    }
    this.#e = exports as unknown as KernelExports;
    const abi = this.#e.sw_abi_version();
    if (abi !== ABI_VERSION) {
      throw new Error(`kernel ABI version ${abi}, expected ${ABI_VERSION}`);
    }
  }

  get abiVersion(): number {
    return this.#e.sw_abi_version();
  }

  /** Scratch buffer size in bytes. */
  get bufferBytes(): number {
    return this.#e.sw_buf_cap() >>> 0;
  }

  #view(): DataView {
    // A fresh view per call: a view on a detached buffer would silently read zeros.
    return new DataView(this.#e.memory.buffer, this.#e.sw_buf_ptr() >>> 0, this.bufferBytes);
  }

  #readF32Pairs(n: number): Float32Array {
    const view = this.#view();
    const out = new Float32Array(n * 2);
    for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
    return out;
  }

  #readU32s(n: number): Uint32Array {
    const view = this.#view();
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getUint32(i * 4, true);
    return out;
  }

  setOrigin(lat0: number, lon0: number): void {
    this.#e.sw_set_origin(lat0, lon0);
  }

  /**
   * Local metres around the origin: x east, y north. Both NaN when the origin or either
   * coordinate is not finite: a point is projected whole or not at all. (Each kernel export
   * sees only its own coordinate, so this wrapper adds the "either coordinate" half.)
   */
  toLocal(lat: number, lon: number): { x: number; y: number } {
    const x = this.#e.sw_to_local_x(lon);
    const y = this.#e.sw_to_local_y(lat);
    if (Number.isNaN(x) || Number.isNaN(y)) return { x: Number.NaN, y: Number.NaN };
    return { x, y };
  }

  /** Compass bearing in degrees, 0 north, clockwise, in [0, 360). NaN for non-finite input. */
  bearing(x0: number, y0: number, x1: number, y1: number): number {
    return this.#e.sw_bearing(x0, y0, x1, y1);
  }

  /** Loads outward leg bearings in degrees. Returns the count, or -1 when refused. */
  loadLegs(bearings: readonly number[]): number {
    if (bearings.length * 4 > this.bufferBytes) return -1;
    const view = this.#view();
    bearings.forEach((b, i) => view.setFloat32(i * 4, b, true));
    return this.#e.sw_legs_load(bearings.length);
  }

  /** Approach leg for a travel heading, or `UNPLACED`. */
  legForHeading(headingDeg: number): number {
    return this.#e.sw_leg_for_heading(headingDeg);
  }

  /** A `TURN` value, or `TURN_INVALID` for a leg that is not a loaded integer index. */
  classifyTurn(fromLeg: number, toLeg: number): number {
    if (!isLeg(fromLeg) || !isLeg(toLeg)) return TURN_INVALID;
    return this.#e.sw_classify_turn(fromLeg, toLeg) >>> 0;
  }

  /**
   * Exit leg for a turn from `fromLeg`, or `UNPLACED` when the corner has no such exit, or
   * when `fromLeg` is not an integer leg index or `turn` is not one of the four `TURN` values.
   */
  snapMovement(fromLeg: number, turn: number): number {
    if (!isLeg(fromLeg) || !isTurn(turn)) return UNPLACED;
    return this.#e.sw_snap_movement(fromLeg, turn);
  }

  /** `fromLeg << 8 | turn`, or `KEY_INVALID` unless fromLeg is an integer 0 to 255 and
   * `turn` one of the four `TURN` values. */
  movementKey(fromLeg: number, turn: number): number {
    if (!Number.isInteger(fromLeg) || fromLeg < 0 || fromLeg > 0xff || !isTurn(turn)) {
      return KEY_INVALID;
    }
    return this.#e.sw_movement_key(fromLeg, turn) >>> 0;
  }

  /**
   * Arrow path as interleaved x, y pairs. Empty when the kernel refuses the input, and when
   * a leg is not an integer index or `nPts` is not an integer from 2 to what the buffer holds.
   */
  arcPath(fromLeg: number, toLeg: number, laneOffsetM: number, nPts: number): Float32Array {
    const maxPts = Math.floor(this.bufferBytes / 8);
    if (!isLeg(fromLeg) || !isLeg(toLeg) || !Number.isInteger(nPts) || nPts < 2 || nPts > maxPts) {
      return new Float32Array(0);
    }
    return this.#readF32Pairs(this.#e.sw_arc_path(fromLeg, toLeg, laneOffsetM, nPts) >>> 0);
  }

  /**
   * Loads movement records. Returns the count, or -1 (keeping the records loaded before)
   * when there are too many or any record has a `fromLeg`, `turn` or `flags` outside the
   * ranges `KernelRecord` documents. A turn above `TURN.U_TURN` is stored as `NON_TURN`.
   */
  loadRecords(records: readonly KernelRecord[]): number {
    if (records.length * RECORD_BYTES > this.bufferBytes) return -1;
    if (!records.every(recordFits)) return -1;
    const view = this.#view();
    records.forEach((r, i) => {
      const o = i * RECORD_BYTES;
      view.setFloat32(o, r.x, true);
      view.setFloat32(o + 4, r.y, true);
      view.setInt8(o + 8, r.fromLeg);
      view.setUint8(o + 9, r.turn <= TURN.U_TURN ? r.turn : NON_TURN);
      view.setUint16(o + 10, r.flags, true);
    });
    return this.#e.sw_records_load(records.length);
  }

  /** Indices of loaded records within `rM` metres of (x, y), boundary included. */
  withinRadius(x: number, y: number, rM: number): Uint32Array {
    return this.#readU32s(this.#e.sw_within_radius(x, y, rM) >>> 0);
  }

  /** Loaded records with this movement key. 0 for a value `movementKey` cannot return. */
  countSameMovement(key: number): number {
    if (!isKey(key)) return 0;
    return this.#e.sw_count_same_movement(key) >>> 0;
  }

  /** Indices of loaded records with this movement key, in load order. Empty for a value
   * `movementKey` cannot return. */
  matchSameMovement(key: number): Uint32Array {
    if (!isKey(key)) return new Uint32Array(0);
    return this.#readU32s(this.#e.sw_match_same_movement(key) >>> 0);
  }

  /** One pile position (x, y pair) per record with this key, in load order. Empty for a
   * value `movementKey` cannot return. */
  pileLayout(key: number, spacingM: number): Float32Array {
    if (!isKey(key)) return new Float32Array(0);
    return this.#readF32Pairs(this.#e.sw_pile_layout(key, spacingM) >>> 0);
  }
}

/** Lowercase hex SHA-256 of some bytes, with Web Crypto (browser, Node and Convex). */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

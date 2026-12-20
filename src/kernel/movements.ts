// Crash records and movement keys, in the kernel's terms. Framework-free: accounts.add and
// proof.kernelParity in Convex and the parity check in the browser all count with these two
// functions, so the two runtimes count by one rule and one encoding.
//
// A movement key is "<legId>:<maneuver>". accounts.add writes one on each account. A crash can
// hold several: one for each way its vehicles moved. The record is drawn under the first of them
// (movementKey, which convex/seed.ts stores) and counted, once, under every one. The kernel's own
// key is `fromLeg << 8 | turn`, with fromLeg the leg's index in the corner's leg list.

import { NON_TURN, RECORD_BYTES, TURN, type KernelRecord, type SorryKernel } from "./api";

/** The ways the vehicles of a crash moved. Both are absent when none was placed and moved. */
export interface Movements {
  /** The movement of the first vehicle that was placed and moved: the one the record is drawn under. */
  movementKey?: string;
  /** Each other way a vehicle of the crash moved, once. Absent when there is none. */
  otherMovements?: readonly string[];
}

/** A crash record as the corner queries return it. */
export interface MovementRecord extends Movements {
  x: number;
  y: number;
}

/** The leg id and maneuver of "<legId>:<maneuver>", or null when the key has no colon. */
export function splitMovementKey(key: string): { legId: string; maneuver: string } | null {
  const at = key.lastIndexOf(":");
  if (at <= 0 || at === key.length - 1) return null;
  return { legId: key.slice(0, at), maneuver: key.slice(at + 1) };
}

/** The `TURN` value for a maneuver name, or null for one that is not a turn (STOPPED and so on). */
function turnOf(maneuver: string): number | null {
  return Object.hasOwn(TURN, maneuver) ? TURN[maneuver as keyof typeof TURN] : null;
}

/**
 * The ways a crash's vehicles moved, in vehicle order. Only a vehicle placed on a leg that went
 * straight, turned left or right, or made a U-turn has one: not one that was unplaced, stopped,
 * parked, backing or changing lanes.
 */
export function movementFieldsOf(vehicles: readonly { leg: string | null; maneuver: string }[]): {
  movementKey?: string;
  otherMovements?: string[];
} {
  const moved = vehicles.filter((v) => v.leg !== null && turnOf(v.maneuver) !== null);
  const [movementKey, ...others] = new Set(moved.map((v) => `${v.leg}:${v.maneuver}`));
  if (movementKey === undefined) return {};
  return { movementKey, ...(others.length === 0 ? {} : { otherMovements: others }) };
}

/** Every movement a record counts under, each once. */
export function movementsIn(record: Movements): string[] {
  if (record.movementKey === undefined) return [];
  return [record.movementKey, ...(record.otherMovements ?? [])];
}

/** Whether a vehicle of the crash moved this way: the records a match counts and lights. */
export function movedThatWay(record: Movements, key: string): boolean {
  return movementsIn(record).includes(key);
}

/**
 * One kernel record per crash record and way its vehicles moved, so the kernel counts a crash
 * once under each. A record with no movement, or a movement on a leg this corner does not have,
 * or a maneuver that is not a turn, is kept as a point that matches no movement.
 */
export function toKernelRecords(
  legIds: readonly string[],
  records: readonly MovementRecord[],
): KernelRecord[] {
  return records.flatMap((r): KernelRecord[] => {
    const { x, y } = r;
    const keys = movementsIn(r);
    if (keys.length === 0) return [{ x, y, fromLeg: -1, turn: NON_TURN, flags: 0 }];
    return keys.map((key) => {
      const parts = splitMovementKey(key);
      const leg = parts === null ? -1 : legIds.indexOf(parts.legId);
      const turn = parts === null ? null : turnOf(parts.maneuver);
      return leg === -1 || turn === null
        ? { x, y, fromLeg: -1, turn: NON_TURN, flags: 0 }
        : { x, y, fromLeg: leg, turn, flags: 0 };
    });
  });
}

/**
 * Loads the corner's legs and records into the kernel, then asks it how many crashes hold a
 * vehicle that moved the same way as each key: `sw_count_same_movement`. A key on a leg the
 * corner does not have, or with a maneuver that is not a turn, counts 0.
 */
export function countSameMovements(
  kernel: SorryKernel,
  legs: readonly { legId: string; bearingDeg: number }[],
  records: readonly MovementRecord[],
  keys: readonly string[],
): number[] {
  if (kernel.loadLegs(legs.map((l) => l.bearingDeg)) !== legs.length) {
    throw new Error("the kernel refused this corner's legs");
  }
  const legIds = legs.map((l) => l.legId);
  const wanted = keys.map((key) => {
    const parts = splitMovementKey(key);
    const leg = parts === null ? -1 : legIds.indexOf(parts.legId);
    const turn = parts === null ? null : turnOf(parts.maneuver);
    return leg === -1 || turn === null ? null : kernel.movementKey(leg, turn);
  });
  const counts = keys.map(() => 0);
  // A crash can be several points, so a large corner can hold more than the kernel takes at once.
  const points = toKernelRecords(legIds, records);
  const atOnce = Math.floor(kernel.bufferBytes / RECORD_BYTES);
  for (let from = 0; from < points.length; from += atOnce) {
    const batch = points.slice(from, from + atOnce);
    if (kernel.loadRecords(batch) !== batch.length) {
      throw new Error("the kernel refused this corner's records");
    }
    wanted.forEach((key, i) => {
      if (key !== null) counts[i]! += kernel.countSameMovement(key);
    });
  }
  return counts;
}

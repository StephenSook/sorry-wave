// Crash records and movement keys, in the kernel's terms. Framework-free: accounts.add and
// proof.kernelParity in Convex and the parity check in the browser all count with these two
// functions, so the two runtimes feed the kernel the same bytes.
//
// A movement key is "<legId>:<maneuver>", as convex/seed.ts writes it on each record (the
// first placed vehicle that turned or went straight) and accounts.add writes it on each
// account. The kernel's own key is `fromLeg << 8 | turn`, with fromLeg the leg's index in the
// corner's leg list.

import { NON_TURN, TURN, type KernelRecord, type SorryKernel } from "./api";

/** A crash record as the corner queries return it. */
export interface MovementRecord {
  x: number;
  y: number;
  movementKey?: string;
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
 * One kernel record per crash record. A record with no movement key, or one on a leg this
 * corner does not have, or a maneuver that is not a turn, is kept as a point that matches no
 * movement.
 */
export function toKernelRecords(
  legIds: readonly string[],
  records: readonly MovementRecord[],
): KernelRecord[] {
  return records.map((r) => {
    const parts = r.movementKey === undefined ? null : splitMovementKey(r.movementKey);
    const leg = parts === null ? -1 : legIds.indexOf(parts.legId);
    const turn = parts === null ? null : turnOf(parts.maneuver);
    return leg === -1 || turn === null
      ? { x: r.x, y: r.y, fromLeg: -1, turn: NON_TURN, flags: 0 }
      : { x: r.x, y: r.y, fromLeg: leg, turn, flags: 0 };
  });
}

/**
 * Loads the corner's legs and records into the kernel, then asks it how many records move
 * the same way as each key: `sw_count_same_movement`. A key on a leg the corner does not have,
 * or with a maneuver that is not a turn, counts 0.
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
  if (kernel.loadRecords(toKernelRecords(legIds, records)) !== records.length) {
    throw new Error("the kernel refused this corner's records");
  }
  return keys.map((key) => {
    const parts = splitMovementKey(key);
    const leg = parts === null ? -1 : legIds.indexOf(parts.legId);
    const turn = parts === null ? null : turnOf(parts.maneuver);
    if (leg === -1 || turn === null) return 0;
    return kernel.countSameMovement(kernel.movementKey(leg, turn));
  });
}

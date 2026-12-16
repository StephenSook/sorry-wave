// Turns spoken streets plus a maneuver into corner legs (the "turn rule").
//
// A street names two legs at a full crossing, so the street alone cannot say
// which way a vehicle came in. The maneuver settles it when only one approach
// on the "from" street can make that turn onto the "to" street.
//
// Exits are classified by the angle between the travel heading and each leg,
// not by a fixed heading plus or minus 90 degrees: at skewed corners (Atlantic
// Ave x Flatbush Ave meet at about 36 degrees) a fixed rule leaves real right
// turns with no exit at all.
import type { CornerLeg, CornerLexicon } from "./lexicon";

export type Maneuver = "STRAIGHT" | "LEFT" | "RIGHT" | "U_TURN";

/** Signed angle a minus b, in (-180, 180]. Positive is clockwise (a right turn). */
export function angleDiff(a: number, b: number): number {
  let d = (((a - b) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

/** Widest bend still read as straight on. */
const STRAIGHT_MAX = 60;
/** Turn angles closer to straight or to a U-turn than this are not read as left or right. */
const TURN_MIN = 15;
const TURN_MAX = 165;

/** The leg a vehicle leaves by, given the leg it came in on and its maneuver. */
export function exitLeg(
  approach: CornerLeg,
  maneuver: Maneuver,
  legs: CornerLeg[],
): CornerLeg | undefined {
  if (maneuver === "U_TURN") return approach;
  const heading = (approach.bearingDeg + 180) % 360;
  const others = legs
    .filter((l) => l.legId !== approach.legId)
    .map((l) => ({ leg: l, angle: angleDiff(l.bearingDeg, heading) }));
  const straight = others
    .filter((o) => Math.abs(o.angle) <= STRAIGHT_MAX)
    .sort((a, b) => Math.abs(a.angle) - Math.abs(b.angle))[0];
  if (maneuver === "STRAIGHT") return straight?.leg;
  const sign = maneuver === "RIGHT" ? 1 : -1;
  return others
    .filter((o) => o !== straight)
    .filter((o) => sign * o.angle > TURN_MIN && sign * o.angle < TURN_MAX)
    .sort((a, b) => Math.abs(a.angle - sign * 90) - Math.abs(b.angle - sign * 90))[0]?.leg;
}

export interface LegOption {
  fromLeg: string;
  toLeg: string;
}

export type LegStatus = "placed" | "ambiguous" | "no_street" | "no_exit";

export interface LegResult {
  status: LegStatus;
  /** Set only when exactly one approach fits. */
  fromLeg?: string;
  toLeg?: string;
  /** Every approach that fits, when more than one does. */
  options: LegOption[];
}

/**
 * Applies the turn rule. fromStreet limits the approach legs, toStreet limits
 * the exit legs. With neither, nothing can be placed.
 */
export function resolveLegs(
  corner: CornerLexicon,
  maneuver: Maneuver,
  fromStreet?: string,
  toStreet?: string,
): LegResult {
  if (!fromStreet && !toStreet) return { status: "no_street", options: [] };
  const approaches = corner.legs.filter((l) => !fromStreet || l.streetId === fromStreet);
  const options: LegOption[] = [];
  for (const approach of approaches) {
    const exit = exitLeg(approach, maneuver, corner.legs);
    if (!exit) continue;
    if (toStreet && exit.streetId !== toStreet) continue;
    options.push({ fromLeg: approach.legId, toLeg: exit.legId });
  }
  if (options.length === 1) return { status: "placed", ...options[0], options };
  if (options.length === 0) return { status: "no_exit", options };
  return { status: "ambiguous", options };
}

// Turns the parser's word-level facts (the turn class and the streets named) into legs and
// an arrow, using the geometry kernel alone. The parser never decides legs, so the words
// and the drawing can never disagree. Framework-free: the browser and Convex call this one
// function with their own kernel instance.

import { TURN, UNPLACED, type SorryKernel } from "./api";

export type MovementClass = keyof typeof TURN;

/** One leg of a corner, as data/corners/<slug>.json stores it. */
export interface PlaceLeg {
  legId: string;
  /** Outward bearing from the centre, degrees from north, clockwise. */
  bearingDeg: number;
}

/** What the words said: the turn class and, when said, the streets on either side of it. */
export interface MovementFacts {
  movement: MovementClass;
  fromStreet?: string;
  toStreet?: string;
  /** Which way the mover was going along fromStreet, degrees from north ("heading east"). */
  heading?: number;
}

export interface PlacedMove {
  fromLeg: string;
  toLeg: string;
  /** Arrow path in local metres around the corner centre, as x, y pairs. */
  arc: number[];
}

export type Placement =
  | { status: "placed"; move: PlacedMove }
  /** More than one approach fits the words: the screen asks which street. */
  | { status: "ambiguous"; options: PlacedMove[] }
  /** The corner has no exit for this turn on the streets named. */
  | { status: "no_exit" };

/** Points in every arrow path. */
export const ARC_POINTS = 24;
/** Arrows sit this far right of each leg's centre line, where traffic keeps right. */
export const ARC_LANE_OFFSET_M = 3;
/**
 * A heading fits an approach leg when the leg points within this many degrees of where the
 * mover came from (the heading turned around). A street at right angles to the heading fits
 * neither of its legs.
 */
export const HEADING_FIT_DEG = 60;

/** The smaller angle between two bearings, 0 to 180 degrees. */
function angleBetween(a: number, b: number): number {
  const d = (((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

const COMPASS_SUFFIX = /-(?:n|ne|e|se|s|sw|w|nw)$/;

/** The street a leg belongs to: its id without the compass suffix ("barrett-lakes-se"). */
export function streetOfLeg(legId: string): string {
  if (!COMPASS_SUFFIX.test(legId)) throw new Error(`leg id ${legId} has no compass suffix`);
  return legId.replace(COMPASS_SUFFIX, "");
}

/**
 * Every approach leg on `fromStreet` (or every leg when no street was said), each snapped by
 * the kernel to its exit for the turn, kept when the exit is on `toStreet` (when said). When
 * more than one fits and a heading was said, only the legs it fits stay; a heading that fits
 * none of them is ignored.
 */
export function placeMovement(
  kernel: SorryKernel,
  legs: readonly PlaceLeg[],
  facts: MovementFacts,
): Placement {
  if (kernel.loadLegs(legs.map((l) => l.bearingDeg)) !== legs.length) {
    throw new Error("the kernel refused this corner's legs");
  }
  const turn = TURN[facts.movement];
  let moves: PlacedMove[] = [];
  const cameFrom: number[] = [];
  legs.forEach((from, i) => {
    if (facts.fromStreet !== undefined && streetOfLeg(from.legId) !== facts.fromStreet) return;
    const j = kernel.snapMovement(i, turn);
    if (j === UNPLACED) return;
    const to = legs[j];
    if (to === undefined) throw new Error(`the kernel snapped to leg ${j}, which does not exist`);
    if (facts.toStreet !== undefined && streetOfLeg(to.legId) !== facts.toStreet) return;
    const arc = Array.from(kernel.arcPath(i, j, ARC_LANE_OFFSET_M, ARC_POINTS));
    if (arc.length !== ARC_POINTS * 2) throw new Error(`the kernel drew no arc for ${i} to ${j}`);
    moves.push({ fromLeg: from.legId, toLeg: to.legId, arc });
    cameFrom.push(from.bearingDeg);
  });
  const { heading } = facts;
  if (heading !== undefined && moves.length > 1) {
    const behind = (heading + 180) % 360;
    const fit = moves.filter((_, k) => angleBetween(cameFrom[k], behind) <= HEADING_FIT_DEG);
    if (fit.length > 0) moves = fit;
  }
  if (moves.length === 0) return { status: "no_exit" };
  if (moves.length === 1) return { status: "placed", move: moves[0] };
  return { status: "ambiguous", options: moves };
}

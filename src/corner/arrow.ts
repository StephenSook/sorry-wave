// A person's arrow on the corner: where the words, or the legs they tapped, put it. The
// geometry kernel alone chooses legs and draws the path (src/kernel/place.ts); this file only
// asks it, and names the parts of the result. Pure functions, no React.
import type { Maneuver, Movement, ParseResult, PartialParse } from "../../convex/parse/grammar";
import type { CornerLexicon } from "../../convex/parse/lexicon";
import { TURN, UNPLACED, type SorryKernel } from "../kernel/api";
import {
  ARC_LANE_OFFSET_M,
  ARC_POINTS,
  placeMovement,
  streetOfLeg,
  type PlacedMove,
  type PlaceLeg,
  type Placement,
} from "../kernel/place";
import { svgPath, type Pt } from "./geometry";

/** How an account was told. Every arrow carries one of these. */
export type ArrowEngine = "voice" | "typed" | "tap" | "replay";
/** An arrow's tag: how it was told, or "story" for home's newest public story, however told. */
export type ArrowTag = ArrowEngine | "story";

export const ENGINE_LABEL: Readonly<Record<ArrowTag, string>> = {
  voice: "Voice",
  typed: "Typed",
  tap: "Tap",
  replay: "Recorded example",
  story: "Newest story",
};

/** The arrow for one approach leg and turn: the kernel snaps the exit and draws the path. */
export function moveFor(
  kernel: SorryKernel,
  legs: readonly PlaceLeg[],
  fromLeg: string,
  movement: Maneuver,
): PlacedMove | null {
  const from = legs.findIndex((l) => l.legId === fromLeg);
  if (from === -1) return null;
  if (kernel.loadLegs(legs.map((l) => l.bearingDeg)) !== legs.length) {
    throw new Error("the kernel refused this corner's legs");
  }
  const to = kernel.snapMovement(from, TURN[movement]);
  if (to === UNPLACED || legs[to] === undefined) return null;
  const arc = Array.from(kernel.arcPath(from, to, ARC_LANE_OFFSET_M, ARC_POINTS));
  if (arc.length !== ARC_POINTS * 2) return null;
  return { fromLeg, toLeg: legs[to].legId, arc };
}

/**
 * Where the words put the arrow. When the words allow more than one approach, a leg the
 * person picked chooses among them; a leg the words do not allow is ignored.
 */
export function placeWords(
  kernel: SorryKernel,
  legs: readonly PlaceLeg[],
  movement: Movement,
  pickedLeg?: string,
): Placement {
  const placement = placeMovement(kernel, legs, movement);
  if (placement.status !== "ambiguous" || pickedLeg === undefined) return placement;
  const picked = placement.options.find((o) => o.fromLeg === pickedLeg);
  return picked === undefined ? placement : { status: "placed", move: picked };
}

/** One reading of the words so far: the turn they say and where the kernel puts it. */
export interface ArrowReading {
  movement: Maneuver;
  placement: Placement;
}

export interface ArrowTarget {
  /** From the words marked final only. Only this may commit the arrow. */
  committed: ArrowReading | null;
  /** From every word so far. Moves the arrow at once, drawn as a draft. */
  draft: ArrowReading | null;
}

function reading(
  kernel: SorryKernel,
  legs: readonly PlaceLeg[],
  result: ParseResult | null,
): ArrowReading | null {
  if (result === null || result.kind !== "movement") return null;
  return { movement: result.movement, placement: placeMovement(kernel, legs, result) };
}

/** Where streaming words put the arrow: committed from final words, draft from all of them. */
export function followPartial(
  kernel: SorryKernel,
  legs: readonly PlaceLeg[],
  partial: PartialParse,
): ArrowTarget {
  return {
    committed: reading(kernel, legs, partial.committed),
    draft: reading(kernel, legs, partial.draft),
  };
}

/** The arrows a placement draws: one when placed, one per option when it is ambiguous. */
export function movesOf(placement: Placement): PlacedMove[] {
  if (placement.status === "placed") return [placement.move];
  if (placement.status === "ambiguous") return placement.options;
  return [];
}

const SIDES: Readonly<Record<string, string>> = {
  n: "north",
  ne: "northeast",
  e: "east",
  se: "southeast",
  s: "south",
  sw: "southwest",
  w: "west",
  nw: "northwest",
};

/** The side of the corner a leg leaves on, from its id: "west" for "roosevelt-w". */
export function legSide(legId: string): string {
  const suffix = legId.slice(legId.lastIndexOf("-") + 1);
  return SIDES[suffix] ?? suffix;
}

/** The street a leg is on, as the corner's lexicon names it: "Roosevelt Rd". */
export function legStreet(lexicon: CornerLexicon, legId: string): string {
  const id = streetOfLeg(legId);
  return lexicon.streets.find((s) => s.id === id)?.name ?? id;
}

/**
 * The plain sentence a tapped leg and turn stand for. It is what the consent step shows and
 * what is saved when the person confirms, and the grammar reads it back as the same movement.
 */
export function tapSentence(
  lexicon: CornerLexicon,
  move: Pick<PlacedMove, "fromLeg" | "toLeg">,
  movement: Maneuver,
): string {
  const from = legStreet(lexicon, move.fromLeg);
  const to = legStreet(lexicon, move.toLeg);
  switch (movement) {
    case "LEFT":
      return `Turning left from ${from} onto ${to}.`;
    case "RIGHT":
      return `Turning right from ${from} onto ${to}.`;
    case "STRAIGHT":
      return `Going straight on ${from}.`;
    case "U_TURN":
      return `Making a U-turn on ${from}.`;
  }
}

/** The three parts of an arrow, in the order it is drawn. */
export type Segment = "approach" | "turn" | "exit";

/**
 * Which part of the arrow each lit word moved, by word index: the street they came along moves
 * the approach, the turn words move the turn, the street they turned onto moves the exit.
 */
export function wordSegments(movement: Movement): Map<number, Segment> {
  const out = new Map<number, Segment>();
  for (const e of movement.evidence) {
    if (e.words === undefined) continue;
    let segment: Segment | undefined;
    if (e.role === "maneuver" || e.role === "correction") segment = "turn";
    else if (e.role === "street") {
      const hit = movement.streetsHeard.find((h) => h.start === e.start);
      if (hit?.streetId === movement.fromStreet) segment = "approach";
      else if (hit?.streetId === movement.toStreet) segment = "exit";
    }
    if (segment === undefined) continue;
    for (let i = e.words[0]; i <= e.words[1]; i++) out.set(i, segment);
  }
  return out;
}

/** The arrow's path as three SVG paths (north up), each starting where the last one ends. */
export function arrowParts(arc: readonly number[]): { segment: Segment; d: string }[] {
  const points: Pt[] = [];
  for (let i = 0; i + 1 < arc.length; i += 2) points.push([arc[i], arc[i + 1]]);
  const a = Math.floor((points.length - 1) / 3);
  const b = Math.floor((2 * (points.length - 1)) / 3);
  return [
    { segment: "approach", d: svgPath(points.slice(0, a + 1)) },
    { segment: "turn", d: svgPath(points.slice(a, b + 1)) },
    { segment: "exit", d: svgPath(points.slice(b)) },
  ];
}

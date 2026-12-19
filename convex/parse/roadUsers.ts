// Who made the saved move, when a place phrase stands between that road user and the verb: "A
// cyclist next to a parked truck turned right". The grammar looks back from the verb and finds
// "truck". This step runs after it and can change one thing, the name of the road user. It never
// sees the turn, the correction or the streets, so it cannot change them.
//
// It answers only when every word from the start of the clause to the move fits one fixed frame,
// and no later word takes it back. Otherwise the grammar's own name stays. The rules, the reason for
// each, and the stories behind them are in docs/PARTY-IDENTITY.md.
import { partOfAPlace, VEHICLE_WORDS } from "./lexicon";

interface Span {
  start: number;
  end: number;
}

const any = (words: readonly string[]) => `(?:${words.join("|")})`;

const VEHICLE = any([...VEHICLE_WORDS.keys()]);
/** Road users a person names only for what they are. "A woman" or "a biker" can be driving. */
const ROAD_USER = any([
  ...VEHICLE_WORDS.keys(),
  "cyclists?",
  "bicyclists?",
  "pedestrians?",
  "joggers?",
  "runners?",
]);
const ARTICLE = "(?:a|an|the|another)";
const WHICH = "(?:(?:first|second|third|other)\\s+)?";
/** Words that only describe what they stand before. */
const DESCRIBING = any([
  ...["white", "black", "red", "blue", "green", "silver", "gray", "grey", "yellow", "orange"],
  ...["big", "small", "large", "little", "old", "new", "young", "busy"],
  ...["delivery", "school", "city", "pickup"],
]);
const DESCRIBED = `(?:${DESCRIBING}\\s+){0,2}`;

/** A vehicle that stands still: "a parked truck", "the stopped white bus", "parked cars". */
const MARK = "(?:parked|double[- ]parked|stopped|stalled|broken[- ]down|waiting)";
const SOME_CARS = any([...VEHICLE_WORDS.keys()].filter((w) => w.endsWith("s") && w !== "bus"));
const STANDING = `(?:(?:${ARTICLE}|some|two)\\s+${MARK}\\s+${DESCRIBED}${VEHICLE}|parked\\s+${DESCRIBED}${SOME_CARS})`;
/** Places with a vehicle's word in their name. "Her car stop" is not one: it can be
 * "stopped". "A car rental" is not one: it can be a rental car. */
const PLACE = `${ARTICLE}\\s+${DESCRIBED}(?:bus\\s+(?:stop|station|depot|shelter|terminal|garage|lane)|taxi\\s+(?:stand|rank)|cab\\s+stand|truck\\s+stop|car\\s+(?:wash|park|lot|dealership))`;
const BESIDE =
  "(?:next\\s+to|near|by|beside|behind|alongside|past|passing|outside|in\\s+front\\s+of|across\\s+from)";
const BY_VEHICLE = `${BESIDE}\\s+${STANDING}`;
const BY_PLACE = `(?:${BESIDE}|at|leaving)\\s+${PLACE}`;
/** "Who was", "that was", or what the road user was doing there: "riding next to". */
const THERE =
  "(?:(?:who|that)\\s+(?:was|were)\\s+)?(?:(?:riding|biking|cycling|walking|jogging|running|driving|waiting)\\s+)?";
/** One standing vehicle at most: with two, the grammar's name stays. Places can be several. */
const PHRASES =
  `\\s+${THERE}(?:${BY_VEHICLE}(?:\\s+${BY_PLACE})*` +
  `|${BY_PLACE}(?:\\s+${BY_PLACE})*(?:\\s+${BY_VEHICLE}(?:\\s+${BY_PLACE})*)?)\\b`;

/** The whole clause before the move. Groups: the subject's lead, its word, its phrases, "was". */
const FRAME = new RegExp(
  `^(\\s*(?:and\\s+)?${ARTICLE}\\s+${WHICH}${DESCRIBED})(${ROAD_USER})(${PHRASES})` +
    "(?:\\s+coming\\s+the\\s+(?:other|opposite)\\s+way)?" +
    "(?:\\s+(?:just|suddenly))?(\\s+(?:was|were|is|are)(?:\\s+(?:just|suddenly))?)?\\s+$",
);
/** A finished verb needs no "was". An "-ing" verb needs one: without it, either can be moving. */
const FINISHED =
  /^(?:turn(?:ed|s)|ma(?:de|kes)|took|takes|h[au]ngs?|sw[iu]ngs?|hook(?:ed|s)|whip(?:ped|s)|went|goes|came|comes|dr(?:ove|ives)|head(?:ed|s)|fl(?:ew|ies)|sped|speeds|barrel(?:l?ed|s)|zoom(?:ed|s)|rac(?:ed|es)|cruis(?:ed|es)|ran|runs|shot|roll(?:ed|s)|blast(?:ed|s)|blew|blows|cross(?:ed|es)|did|pull(?:ed|s))\b/;
const GOING = /^[a-z]+ing\b/;
/** The grammar's U-turn starts at its "u", after its verb: "made a U-turn". */
const MAKES_A = /\b(?:made|makes|making|did|doing|took|taking|pulled|pulling)\s+an?\s+$/;

/** Words that take something back. One that is not part of a turn's correction may take the name. */
const REPAIR =
  /\b(?:sorry|no|nope|wait|actually|correction|i\s+mean|i\s+meant|scratch\s+that|my\s+mistake|my\s+bad|oops)\b/g;

/**
 * The word of the road user who made the move at `move`, when the grammar took its name from a
 * place phrase (`named`). Undefined keeps the grammar's name.
 *
 * `lower` is the whole story in lowercase, `clauseStart` the grammar's own clause break before the
 * move, and `corrections` every spoken correction of a turn the grammar finds.
 */
export function moverBesideAPlace(
  lower: string,
  clauseStart: number,
  move: Span,
  named: Span,
  corrections: readonly Span[],
): Span | undefined {
  const makes = MAKES_A.exec(lower.slice(clauseStart, move.start));
  const verbAt = makes ? clauseStart + makes.index : move.start;
  const frame = FRAME.exec(lower.slice(clauseStart, verbAt));
  if (!frame) return undefined;
  const [, lead, word, phrases, was] = frame;
  if (!(was ? GOING : FINISHED).test(lower.slice(verbAt))) return undefined;
  const start = clauseStart + lead.length;
  const end = start + word.length;
  const aside = { start: end, end: end + phrases.length };
  if (named.start < aside.start || named.end > aside.end) return undefined;
  if (takenBack(lower, move.end, word, lower.slice(aside.start, aside.end), corrections)) {
    return undefined;
  }
  return { start, end };
}

/** Whether words after the move may say that another road user made it. */
function takenBack(
  lower: string,
  from: number,
  mover: string,
  aside: string,
  corrections: readonly Span[],
): boolean {
  for (const m of lower.slice(from).matchAll(REPAIR)) {
    const at = from + m.index;
    // "No, wait, left": the words that lead to a turn's correction are part of it.
    const leads = corrections.some(
      (c) => at < c.end && (at >= c.start || onlyRepairs(lower.slice(at, c.start))),
    );
    if (!leads) return true;
  }
  // The vehicle that was set aside, again, or a word for any vehicle ("the driver").
  const kinds = new Set(vehiclesIn(aside).map((v) => VEHICLE_WORDS.get(v.word)));
  return vehiclesIn(lower, from).some((v) => {
    const said = VEHICLE_WORDS.get(v.word);
    if (partOfAPlace(lower, v.start, v.start + v.word.length)) return false;
    return kinds.has(said) || (said === null && v.word !== mover);
  });
}

function onlyRepairs(words: string): boolean {
  return words.replace(REPAIR, "").trim().replace(/,/g, "").trim() === "";
}

function vehiclesIn(lower: string, from = 0): { word: string; start: number }[] {
  return [...lower.slice(from).matchAll(new RegExp(`\\b${VEHICLE}\\b`, "g"))].map((m) => ({
    word: m[0],
    start: from + m.index,
  }));
}

/**
 * The place phrases right after a road user's word that ends at `end`: "next to a parked truck". A
 * reply does not count a vehicle in them as a second vehicle.
 */
export function placePhrasesAfter(lower: string, end: number): Span {
  const m = new RegExp(`^${PHRASES}`).exec(lower.slice(end));
  return { start: end, end: end + (m ? m[0].length : 0) };
}

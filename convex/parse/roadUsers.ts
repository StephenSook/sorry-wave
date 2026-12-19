// Who made the saved move, when a place phrase stands between that road user and the verb: "A
// cyclist next to a parked truck turned right". The grammar looks back from the verb and finds
// "truck". This step runs after it and can change one thing, the name of the road user. It returns
// only where that word stands, so it cannot change the turn, the correction or the streets.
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
/**
 * Road users a person names only for what they are, and what each can be doing beside a place. "A
 * woman" or "a biker" can be driving, "a cab" can be a truck's, and "a cyclist who was driving" is
 * not on a bike, so none of those has a name here.
 */
const DRIVING = "driving|riding|waiting";
const ROAD_USERS: readonly (readonly [words: string, doing: string])[] = [
  [any([...VEHICLE_WORDS.keys()].filter((w) => !/^cabs?$/.test(w))), DRIVING],
  ["(?:bi)?cyclists?", "riding|biking|cycling|waiting"],
  [any(["pedestrians?", "joggers?", "runners?"]), "walking|jogging|running|waiting"],
];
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
/**
 * The place phrases, after "who was", "that was" or what the road user was doing there ("riding
 * next to"). One standing vehicle at most: with two, the grammar's name stays. Places can be several.
 */
const phrases = (doing: string) =>
  `\\s+(?:(?:who|that)\\s+(?:was|were)\\s+)?(?:(?:${doing})\\s+)?` +
  `(?:${BY_VEHICLE}(?:\\s+${BY_PLACE})*` +
  `|${BY_PLACE}(?:\\s+${BY_PLACE})*(?:\\s+${BY_VEHICLE}(?:\\s+${BY_PLACE})*)?)\\b`;

/** The whole clause before the move. Groups: the subject's lead, its word, its phrases, "was". */
const FRAMES = ROAD_USERS.map(
  ([words, doing]) =>
    new RegExp(
      `^(\\s*(?:and\\s+)?${ARTICLE}\\s+${WHICH}${DESCRIBED})(${words})(${phrases(doing)})` +
        "(?:\\s+coming\\s+the\\s+(?:other|opposite)\\s+way)?" +
        "(?:\\s+(?:just|suddenly))?(\\s+(?:was|were|is|are)(?:\\s+(?:just|suddenly))?)?\\s+$",
    ),
);
/**
 * A clause that starts after these words may not be one: "the car in the same lane as a cyclist",
 * "a van as well as a cyclist", "everyone but a cyclist".
 */
const HALF_A_CLAUSE =
  /\b(?:as|(?:all|any|every|no)(?:one|body|thing)?\s+but|none\s+but|no\s+one\s+but)$/;
/** A finished verb needs no "was". An "-ing" verb needs one: without it, either can be moving. */
const FINISHED =
  /^(?:turn(?:ed|s)|ma(?:de|kes)|took|takes|h[au]ngs?|sw[iu]ngs?|hook(?:ed|s)|whip(?:ped|s)|went|goes|came|comes|dr(?:ove|ives)|head(?:ed|s)|fl(?:ew|ies)|sped|speeds|barrel(?:l?ed|s)|zoom(?:ed|s)|rac(?:ed|es)|cruis(?:ed|es)|ran|runs|shot|roll(?:ed|s)|blast(?:ed|s)|blew|blows|cross(?:ed|es)|did|pull(?:ed|s))\b/;
const GOING = /^[a-z]+ing\b/;
/** The grammar's U-turn starts at its "u", after its verb: "made a U-turn". */
const MAKES_A = /\b(?:made|makes|making|did|doing|took|taking|pulled|pulling)\s+an?\s+$/;

/** Words that take something back. One that is not part of a turn's correction may take the name. */
const REPAIR =
  "(?:sorry|no|nope|wait|actually|correction|i\\s+mean|i\\s+meant|scratch\\s+that|my\\s+mistake|my\\s+bad|oops)\\b";
/** Repair words in a row: "no, wait". */
const REPAIRS = new RegExp(`\\b${REPAIR}(?:[\\s,]*\\b${REPAIR})*`, "g");
/**
 * Other words that may say someone else made the move: "I take that back", "the one in front did",
 * "it was the mailman", and a "not" or "never" with its own subject. "And didn't signal" has none,
 * so it is still about the road user who moved.
 */
const UNSAID = new RegExp(
  "\\b(?:" +
    [
      "(?:take|taking|took)\\s+(?:all\\s+)?(?:it|that|this)\\s+(?:all\\s+)?back",
      "(?:strike|forget)\\s+(?:it|that)",
      "(?:hold|hang)\\s+on",
      "excuse\\s+me",
      "(?:ignore|cancel|delete|disregard)",
      "(?:start|try)\\s+(?:over|again)",
      "make\\s+(?:that|it)",
      "(?:rather|instead|misspoke|mistaken|wrong|incorrect|mixed|backwards?|both)",
      "(?:maybe|perhaps|probably|might)",
      "could\\s+have\\s+been\\s+(?:an?|the|some)",
      "i\\s+(?:think|guess|believe)\\s+(?:so|it|that|an?|the|some)",
      "or\\s+(?:an?|the|some)",
      "(?:the|that|this|other)\\s+one",
      "(?:it|that)\\s+(?:was|were|is)\\s+(?:an?|the|my|his|her|their|him|them|me|us)",
      "(?<!\\b(?:and|but)\\s+)(?:not|never(?:mind)?|[a-z]+n['\u2019]t|(?:did|do|does|was|were|is|had|could|would)nt)",
    ].join("|") +
    ")\\b",
);
/** The road user stayed where they were: "the cyclist stayed put", "he was just standing there". */
const STAYED =
  "\\s+(?:(?:was|were|is|had)\\s+)?(?:(?:just|only|still)\\s+)?(?:stay|stood|stand|stopp|still|wait|sat\\b|sitting|park|remain|kept)";
/** All that may stand between a turn and its correction, besides street names and repair words. */
const ROUTE_WORDS = /\b(?:from|off|of|on|onto|to|into|toward|towards|at|the)\b/g;

/** What the grammar found in the story, to read the words around it. */
interface Found {
  /** Every spoken correction of a turn. */
  corrections: readonly Span[];
  /** The one that the saved turn uses. */
  applied: Span | undefined;
  /** Every street name. */
  streets: readonly Span[];
}

/**
 * The word of the road user who made the move at `move`, when the grammar took its name from a
 * place phrase (`named`). Undefined keeps the grammar's name.
 *
 * `lower` is the whole story in lowercase and `clauseStart` the grammar's own clause break before
 * the move.
 */
export function moverBesideAPlace(
  lower: string,
  clauseStart: number,
  move: Span,
  named: Span,
  found: Found,
): Span | undefined {
  if (HALF_A_CLAUSE.test(lower.slice(Math.max(0, clauseStart - 24), clauseStart))) return undefined;
  const makes = MAKES_A.exec(lower.slice(clauseStart, move.start));
  const verbAt = makes ? clauseStart + makes.index : move.start;
  const clause = lower.slice(clauseStart, verbAt);
  const frame = FRAMES.map((f) => f.exec(clause)).find((m) => m !== null);
  if (!frame) return undefined;
  const [, lead, word, beside, was] = frame;
  if (!(was ? GOING : FINISHED).test(lower.slice(verbAt))) return undefined;
  const start = clauseStart + lead.length;
  const end = start + word.length;
  const aside = { start: end, end: end + beside.length };
  if (named.start < aside.start || named.end > aside.end) return undefined;
  // The saved turn is the corrected one, so the correction must be this road user's own.
  if (found.applied && !onlyTheRoute(lower, move.end, found.applied.start, found)) return undefined;
  if (takenBack(lower, move.end, word, beside, found.corrections)) return undefined;
  return { start, end };
}

/** Whether a turn and its correction have only streets, route words and repair words between them. */
function onlyTheRoute(lower: string, from: number, to: number, found: Found): boolean {
  let rest = "";
  let at = from;
  for (const s of [...found.streets, ...found.corrections].sort((a, b) => a.start - b.start)) {
    if (s.start < at || s.end > to) continue;
    rest += `${lower.slice(at, s.start)} `;
    at = s.end;
  }
  rest += lower.slice(at, to);
  return !/[^\s,.;]/.test(rest.replace(REPAIRS, " ").replace(ROUTE_WORDS, " "));
}

/** Whether words after the move may say that another road user made it. */
function takenBack(
  lower: string,
  from: number,
  mover: string,
  aside: string,
  corrections: readonly Span[],
): boolean {
  const later = lower.slice(from);
  for (const m of later.matchAll(REPAIRS)) {
    // "No, wait, left": the words that lead to a turn's correction are part of it.
    const start = from + m.index;
    const end = start + m[0].length;
    if (!corrections.some((c) => c.start >= start && c.start < end)) return true;
  }
  if (UNSAID.test(later)) return true;
  if (new RegExp(`\\b(?:${mover}|he|she|they)${STAYED}`).test(later)) return true;
  // The vehicle that was set aside, again, or a word for any vehicle ("the driver").
  const kinds = new Set(vehiclesIn(aside).map((v) => VEHICLE_WORDS.get(v.word)));
  return vehiclesIn(lower, from).some((v) => {
    const said = VEHICLE_WORDS.get(v.word);
    if (partOfAPlace(lower, v.start, v.start + v.word.length)) return false;
    return kinds.has(said) || (said === null && v.word !== mover);
  });
}

function vehiclesIn(lower: string, from = 0): { word: string; start: number }[] {
  return [...lower.slice(from).matchAll(new RegExp(`\\b${VEHICLE}\\b`, "g"))].map((m) => ({
    word: m[0],
    start: from + m.index,
  }));
}

/**
 * The place phrases right after a vehicle's word that ends at `end`: "next to a parked truck". A
 * reply does not count a vehicle in them as a second vehicle.
 */
export function placePhrasesAfter(lower: string, end: number): Span {
  const m = new RegExp(`^${phrases(DRIVING)}`).exec(lower.slice(end));
  return { start: end, end: end + (m ? m[0].length : 0) };
}

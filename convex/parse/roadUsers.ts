// Who made the saved move, when a place phrase stands between that road user and the verb: "A
// cyclist next to a parked truck turned right". The grammar looks back from the verb and finds
// "truck". This step runs after it and can change one thing, the name of the road user. It returns
// only where that word stands, so it cannot change the turn, the correction or the streets.
//
// It answers only when every word from the start of the clause to the move fits one fixed frame,
// and every word after the move is one it knows to be harmless. Otherwise the grammar's own name
// stays. The rules, the reason for each, and the stories behind them are in docs/PARTY-IDENTITY.md.
import { VEHICLE_WORDS } from "./lexicon";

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
/** A finished verb needs no "was". An "-ing" verb needs one: without it, either can be moving. */
const FINISHED =
  /^(?:turn(?:ed|s)|ma(?:de|kes)|took|takes|h[au]ngs?|sw[iu]ngs?|hook(?:ed|s)|whip(?:ped|s)|went|goes|came|comes|dr(?:ove|ives)|head(?:ed|s)|fl(?:ew|ies)|sped|speeds|barrel(?:l?ed|s)|zoom(?:ed|s)|rac(?:ed|es)|cruis(?:ed|es)|ran|runs|shot|roll(?:ed|s)|blast(?:ed|s)|blew|blows|cross(?:ed|es)|did|pull(?:ed|s))\b/;
const GOING = /^[a-z]+ing\b/;
/** The grammar's U-turn starts at its "u", after its verb: "made a U-turn". */
const MAKES_A = /\b(?:made|makes|making|did|doing|took|taking|pulled|pulling)\s+an?\s+$/;

/** Words that take something back. They are harmless only where they lead to a turn's correction. */
const REPAIR =
  "(?:sorry|no|nope|wait|actually|correction|i\\s+mean|i\\s+meant|scratch\\s+that|my\\s+mistake|my\\s+bad|oops)\\b";
/** Repair words in a row: "no, wait". */
const REPAIRS = new RegExp(`\\b${REPAIR}(?:[\\s,]*\\b${REPAIR})*`, "g");

const words = (...list: string[]) => list.map((w) => w.replaceAll(" ", "\\s+"));
const VERY = "(?:(?:so|way|too|really|very|pretty|super)\\s+){0,2}";
const NEARLY = "(?:(?:almost|nearly|just|barely|narrowly)\\s+)?";
const WHOM =
  "(?:me|us|him|her|them|my (?:bike|leg|foot|arm|wheel|dog|stroller)|the (?:first|other) one)";
const HURT =
  "(?:hit|hitting|clipped|clipping|struck|bumped|missed|missing|killed|hurt|ran over|ran into|scared)";
const AROUND =
  "(?:crosswalk|intersection|corner|light|red light|green light|stop sign|bike lane|lane|street|road|sidewalk|curb)";
const NOT_DONE =
  "(?:signal(?:l?ed)?|look(?:ed)?|stop(?:ped)?|slow(?:ed)?(?: down)?|yield(?:ed)?|braked?|(?:see|saw|noticed?) (?:me|us|him|her|them)(?: coming)?)";
const WHERE_AND_WHEN = words(
  "(?:right |directly |straight )?(?:in front of|next to|into|at|past|toward|towards|by|behind|beside|near|around) (?:me|us|my (?:lane|path|way|bike))",
  `(?:in|into|through|across|at|on|by|near) (?:the|a|my) ${AROUND}`,
  "on (?:a )?red(?: light)?",
  `(?:${BESIDE}|at) ${PLACE}`,
  "(?:this|yesterday|in the) (?:morning|afternoon|evening)",
  "yesterday|today|tonight|last (?:night|week|month)|this week",
  "(?:at|around|about) [0-9]{1,2}(?::[0-9]{2})?(?:\\s*[ap]m)?",
);
/** What the speaker was doing, and what they did about it. */
const THE_SPEAKER = words(
  "(?:i|we) (?:was|were) (?:on my bike[\\s,]+)?going straight",
  `(?:i|we) (?:was|were) (?:just |still |already )?(?:walking|crossing|riding|biking|driving|running|jogging|standing|waiting|scared|terrified|on my bike|on foot|(?:in|on|at) (?:the|my) ${AROUND})`,
  "(?:i|we) had (?:the|a) (?:light|green light|green|walk signal|walk sign|walk|right of way)",
  "(?:i|we) had to (?:stop|brake|jump|swerve|step|move|run)(?: (?:short|back|hard|fast|aside|away|out of the way))?",
  "(?:i|we) (?:jumped|stepped|swerved|braked|stopped|waited|fell|yelled|screamed)(?: (?:short|back|hard|aside|off|out of the way|off my bike))?",
  "(?:i|we) (?:had to )?slam(?:med)? (?:on )?(?:my|the) brakes",
);
/** Whole phrases, taken out wherever they stand. */
const phrasesOf = (...list: string[]) => new RegExp(`\\b(?:${list.join("|")})\\b`, "g");

/**
 * What can stand between the start of the story and a clause that is whole: the speaker's own
 * words, where and when. With anyone else in it, the clause can be the second half of another one,
 * and then its first road user did not turn: "the truck that nearly hit, but just missed, a
 * cyclist", "everyone else but a cyclist".
 */
const BEFORE_A_CLAUSE = phrasesOf(
  ...WHERE_AND_WHEN,
  ...THE_SPEAKER,
  // Streets are already out, so the small words around them stand alone.
  "from|on|onto|to|at|the",
  "and|then|but|so|while|when|because",
);

/**
 * Everything a person can say after the move that leaves it with the road user who made it: where,
 * when and how it went, what it did to me, and what I did. Each entry is a whole phrase, so that no
 * two of them add up to "the cyclist went straight" or "he did not". "He" also stands for the road
 * user's own word, and "another" for a second one of the same kind (`onlyHarmless`). Words that only
 * fit a driver ("drove off", "honked") are left out: the road user can be on foot.
 *
 * Both lists say what is safe, on purpose. Lists of what is not safe were tried first. Three reviews
 * each found more for them, and the next one is always a word that nobody thought of.
 */
const HARMLESS = phrasesOf(
  ...words(
    // What it did to me.
    `${NEARLY}(?:got )?${HURT} ${WHOM}`,
    "(?:almost|nearly) (?:got )?(?:hit|clipped|killed|run over)",
    `could have (?:hit|killed|hurt) ${WHOM}`,
    "(?:was|were) going to hit (?:me|us)",
    `${NEARLY}cut (?:me|us|him|her|them) off`,
    "knocked (?:me|us|him|her|them) (?:down|over|off)",
    // What the road user did not do. "Never" and "didn't" alone can take the move back.
    `(?:didn['\u2019]?t|did not|never) (?:even )?${NOT_DONE}`,
    "(?:wasn['\u2019]?t|was not) (?:even )?(?:looking|signal(?:l)?ing|paying attention)",
    "without (?:even )?(?:signal(?:l)?ing|looking|stopping|slowing(?: down)?|yielding|braking|checking|warning|a signal)",
    // How it went.
    "(?:just )?kept (?:on )?going",
    "(?:sped|rode|took|raced|ran) (?:off|away)",
    "ran (?:the|a) (?:red light|red|light|stop sign)",
    `(?:(?:was|were) )?(?:going )?${VERY}(?:fast|close|quickly)`,
    `it was ${VERY}(?:close|fast|scary)`,
    "it was a (?:very |really )?(?:close call|near miss)",
    "(?:i )?(?:think|thought) (?:he|she|they) (?:saw|would hit|was going to hit|were going to hit) (?:me|us)",
    // Another road user with the same word has the same name, whatever it did.
    "another(?: coming the (?:other|opposite) way)? (?:turned|went|was turning|was going)(?: (?:right|left|straight))?",
  ),
  ...WHERE_AND_WHEN,
  ...THE_SPEAKER,
  // Last, or "at" would come out of "at the light".
  "from|off|of|on|onto|to|into|toward|towards|at|the",
  "and|then|but|so|while|when|as|because|before|after|until",
  "i|we|he|she|they",
);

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
  if (!startsAClause(lower, clauseStart, found.streets)) return undefined;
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
  if (!onlyHarmless(lower, move.end, word, found)) return undefined;
  return { start, end };
}

/**
 * Whether the clause that starts at `start` is whole: nothing before it can be its first half. A full
 * stop proves nothing: it can be part of "Chastain Rd." or "5 p.m.", or a pause in speech.
 */
function startsAClause(lower: string, start: number, streets: readonly Span[]): boolean {
  // "As" is not on the list: "crossing as a cyclist" says what the speaker is.
  return !/[^\s,.;!?]/.test(outside(lower, 0, start, streets).replace(BEFORE_A_CLAUSE, " "));
}

/** The words from `from` to `to` that stand in none of the spans. */
function outside(lower: string, from: number, to: number, spans: readonly Span[]): string {
  let rest = "";
  let at = from;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    if (s.end <= at || s.start >= to) continue;
    if (s.start > at) rest += `${lower.slice(at, s.start)} `;
    at = s.end;
  }
  return at < to ? rest + lower.slice(at, to) : rest;
}

/** Whether a turn and its correction have only streets, route words and repair words between them. */
function onlyTheRoute(lower: string, from: number, to: number, found: Found): boolean {
  const rest = outside(lower, from, to, [...found.streets, ...found.corrections]);
  return !/[^\s,.;]/.test(rest.replace(REPAIRS, " ").replace(ROUTE_WORDS, " "));
}

/** Whether every word after the move is a street, part of a turn's correction, or harmless. */
function onlyHarmless(lower: string, from: number, mover: string, found: Found): boolean {
  // "No, wait, left": the repair words that lead to a turn's correction are part of it.
  const leads = [...lower.slice(from).matchAll(REPAIRS)]
    .map((m) => ({ start: from + m.index, end: from + m.index + m[0].length }))
    .filter((r) => found.corrections.some((c) => c.start >= r.start && c.start < r.end));
  const rest = outside(lower, from, lower.length, [
    ...found.streets,
    ...found.corrections,
    ...leads,
  ])
    .replace(
      new RegExp(`\\b(?:another|(?:a|the)\\s+(?:second|third|other))\\s+${mover}\\b`, "g"),
      "another",
    )
    .replace(new RegExp(`\\bthe\\s+${mover}\\b`, "g"), "he");
  return !/[^\s,.;:!?-]/.test(rest.replace(HARMLESS, " "));
}

/**
 * The place phrases right after a vehicle's word that ends at `end`: "next to a parked truck". A
 * reply does not count a vehicle in them as a second vehicle.
 */
export function placePhrasesAfter(lower: string, end: number): Span {
  const m = new RegExp(`^${phrases(DRIVING)}`).exec(lower.slice(end));
  return { start: end, end: end + (m ? m[0].length : 0) };
}

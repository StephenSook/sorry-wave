// Corner vocabulary shared by the browser and Convex. Pure, no network.

/** One word from a streaming transcript turn. Times are in milliseconds. */
export interface Word {
  text: string;
  start: number;
  end: number;
  confidence: number;
  word_is_final: boolean;
}

export interface CornerStreet {
  /** Stable id, the prefix of this street's leg ids in data/corners, e.g. "frey" for "frey-nw". */
  id: string;
  /** Display name, e.g. "Frey Rd". */
  name: string;
  /**
   * Lowercase spellings to accept, the canonical one first. The rest are spellings the
   * speech model was heard to write for this street, e.g. ["halsted", "allstate"].
   */
  variants: string[];
}

/** The words a person may use at one corner. Geometry lives in the kernel, not here. */
export interface CornerLexicon {
  slug: string;
  streets: CornerStreet[];
  /** Places near the corner, as written, e.g. "Barclays Center". Never treated as streets. */
  landmarks: string[];
}

/** A corner street heard in the text, with the exact characters heard. */
export interface StreetHit {
  streetId: string;
  name: string;
  heard: string;
  start: number;
  end: number;
  /** True when the heard spelling is not the canonical one (for example "Frye" for Frey). */
  variant: boolean;
}

/**
 * The words the parser reads as a vehicle, each with the words a reply says for it. The
 * parser's vehicle pattern is built from these keys, so the two cannot drift. A reply says
 * only these fixed words, never what the person typed. null, and any word not listed here,
 * names no kind of vehicle ("driver", a brand that makes cars and trucks), so a reply says
 * "A vehicle".
 */
export const VEHICLE_WORDS: ReadonlyMap<string, string | null> = new Map([
  ["car", "A car"],
  ["cars", "A car"],
  ["sedan", "A car"],
  ["sedans", "A car"],
  ["truck", "A truck"],
  ["trucks", "A truck"],
  ["semi", "A truck"],
  ["semis", "A truck"],
  ["pickup", "A pickup truck"],
  ["pickups", "A pickup truck"],
  ["bus", "A bus"],
  ["buses", "A bus"],
  ["taxi", "A taxi"],
  ["taxis", "A taxi"],
  ["cab", "A taxi"],
  ["cabs", "A taxi"],
  ["suv", "An SUV"],
  ["suvs", "An SUV"],
  ["van", "A van"],
  ["vans", "A van"],
  ["minivan", "A van"],
  ["motorcycle", "A motorcycle"],
  ["motorcycles", "A motorcycle"],
  ["motorbike", "A motorcycle"],
  ["motorbikes", "A motorcycle"],
  ["ambulance", "An ambulance"],
  ["driver", null],
  ["drivers", null],
  ["motorist", null],
  ["motorists", null],
  ["vehicle", null],
  ["vehicles", null],
  ["jeep", null],
  ["jeeps", null],
  ["uber", null],
  ["lyft", null],
  ["tesla", null],
  ["honda", null],
  ["toyota", null],
  ["ford", null],
  ["chevy", null],
]);

/** The parser's words for a cyclist, a person on foot, and an unnamed person (who was driving). */
export const CYCLIST_WORDS = String.raw`cyclists?|bikers?|bicyclists?|someone\s+on\s+a\s+bike|scooter\s+riders?`;
export const WALKER_WORDS = String.raw`pedestrians?|peds|joggers?|runners?|kids?|woman|women|man|men|students?|person|people\s+walking`;
export const SOMEONE_WORDS = "somebody|someone|guy|dude|lady";

/** "Pickup" or "drop-off" between a party word and its place: "the Uber pickup zone". */
const PICKUP = String.raw`(?:[\s-]+(?:pickup|drop-?off))?`;
/** After a party word, nouns that always make it part of a place: "the bus lane", "a bus station". */
const PLACE_NOUN_AFTER = /^[\s-]+(?:lanes?|shelters?|racks?|stations?|depots?|terminals?)\b/;
/** "Stop", "line" and "stand" after a hyphen: "the bus-stop". */
const HYPHEN_PLACE_AFTER = /^\s*-\s*(?:stops?|lines?|stands?)\b/;
/** One stop, line or stand: a place ("near the bus stop") or what a road user did ("saw a truck stop"). */
const ONE_PLACE_OR_VERB_AFTER = /^\s+(?:stop|line|stand)\b/;
/** Any stop, line or stand, one or many: "the bus stop", "the truck stops", "a car lines up". */
const ANY_PLACE_OR_VERB_AFTER = /^\s+(?:stops?|lines?|stands?)\b/;
/**
 * The first frame in which a stop, line or stand after a party word is a place: a place word,
 * then "the", "a" or "an", then at most one more word: "near the bus stop", "passing the bus
 * stop", "in the school pickup line". It holds for one vehicle or many. "Saw the approaching
 * truck stop", "two of the cars stop" and "the first of those two cars stop" are not in it.
 */
const PLACE_WORDS =
  "near|at|by|in|inside|from|to|past|passing|passed|beyond|behind|beside|outside|across|into|onto|on|off|opposite|toward|towards|around|through|along|leaving|left|approaching|reaching";
const PLACE_BEFORE = new RegExp(String.raw`\b(?:${PLACE_WORDS})\s+(?:the|a|an)\s+(?:[a-z]+\s+)?$`);
/** Words before a place's vehicle that say there is one of it, or many: "the", "two", "one of the". */
const ONE_DET = "the|a|an|another|that|this|my|his|her|our|their|its|some";
const MANY_DET = String.raw`those|these|both|two|three|four|one\s+of\s+(?:the|those|these)`;
/**
 * The parser's party words: the road user whose place the wider frame names comes right before
 * it. A person can also sit in or on the vehicle a place word starts ("A man in a Penske truck
 * rental turned", "a guy in a white van park turned", "a man on his truck route turned"), so
 * after a person's word "in", "inside", "into", "on" and "onto" never start the frame, and the
 * vehicle stays the party, as on main. "A woman near her bus stop" and "a man in front of the
 * bus stop" are still places.
 */
const VEHICLE_OR_CYCLIST = `${[...VEHICLE_WORDS.keys()].join("|")}|${CYCLIST_WORDS}`;
const PERSON = `${WALKER_WORDS}|${SOMEONE_WORDS}`;
const NOT_AFTER_A_PERSON = String.raw`(?:inside|into|onto|on)\s|in\s+(?!front\s+of\b)`;
/** Such words, "one", "of", "and" and "or" never describe the place ("the bus and taxi stand"). */
const NOT_A_DESCRIBER = `${ONE_DET}|those|these|both|two|three|four|one|of|and|or`;
/**
 * The wider frame: a road user's word ("A cyclist", "someone", "a truck"), then a place word,
 * "next to" or "in front of", then such a word, then at most two describing words: "A cyclist near another bus
 * stop", "near one of the taxi stands", "near a busy school bus stop", "in front of the bus stop",
 * "on the cyclist route". One vehicle word may follow them, as in "near the busy school bus pickup
 * zone". So a place only describes a road user the parser knows: in "a BMW by the car dealership
 * turned" or "out of the car wash came a BMW", the car stays the party, as on main, since the
 * parser has no word for the BMW. "Saw the approaching truck stop" and "that truck stops and
 * turns" stay road users that moved.
 */
const wideBefore = (dets: string) =>
  new RegExp(
    String.raw`(?:\b(?:${VEHICLE_OR_CYCLIST})\s+|\b(?:${PERSON})\s+(?!${NOT_AFTER_A_PERSON}))(?:${PLACE_WORDS}|next\s+to|(?:in\s+)?(?:front|out|outside|side|back)\s+of)\s+(?:${dets})\s+(?:(?!(?:${NOT_A_DESCRIBER})\s)[a-z]+\s+){0,2}(?:(?:${[...VEHICLE_WORDS.keys()].join("|")})\s+)?$`,
  );
const WIDE_BEFORE_ANY = wideBefore(`${ONE_DET}|${MANY_DET}`);
const WIDE_BEFORE_MANY = wideBefore(MANY_DET);
/**
 * After that word in the wider frame, the place: stop, line, stand, park, spot, wash, route, zone,
 * bridge, lot, dealership, rank, bay, garage, yard, rental, crosswalk, a parking lot and the like,
 * or "only lane". Each can also be another word ("saw the bus route around", "a truck lot bigger
 * than mine", "a U-Haul truck rental", "a truck - lot of smoke"), so each makes a place only in the
 * frame: "near the car wash", "on the truck route", "in the pickup zone", "by the car lot". With
 * an -s, stop, stand, lot, rank and yard can be what one road user does or how much ("right behind
 * the truck stops and turns left", "a truck lots bigger"), so those make a place only after a word
 * for many: "near two taxi stands".
 */
const WIDE_ONE_AFTER = new RegExp(
  String.raw`^${PICKUP}\s+(?:stop|line|stand|park|spot|wash|route|zone|bridge|lot|dealerships?|rank|bays?|garages?|yard|rentals?|crosswalks?|parking\s+(?:lots?|decks?|garages?|areas?|spots?|spaces?)|only\s+lanes?)\b`,
);
const WIDE_MANY_AFTER = new RegExp(
  String.raw`^${PICKUP}\s+(?:stops|lines|stands|parks|spots|washes|routes|zones|bridges|lots|ranks|yards)\b`,
);
/**
 * Right after the place in the wider frame: the verb of the road user the place describes, "A
 * cyclist near the car wash turned right", "someone in the bus bay was turning". A word such as
 * "and", "me" or "around" after it ("behind that truck stop and turn", "a man in his truck spot
 * me") means the noun was what the vehicle did, so the vehicle stays a road user.
 */
const CLAUSE_VERB_AFTER =
  /^\s+(?:just\s+|suddenly\s+)?(?:was|were|is|are|had|has|did|would|could|turned|turns|made|makes|went|goes|pulled|pulls|came|comes|ran|runs|cut|cuts|swerved|swerves|merged|merges|hit|hits|drove|drives|rode|rides|walked|walks|crossed|crosses|started|starts|tried|tries|backed|backs|veered|veers|darted|darts|stepped|steps|moved|moves|took|takes|got|gets)\b/;
/** "Cars", "buses", "taxis": many road users, where a "stop" after them is what they did. */
const MANY = /(?:[^su]s|buses)$/;

/**
 * Whether the party word at lower[start, end) is part of a place, never a road user: "the bus
 * lane", "a bus station", "the car wash", "the bus-stop", "near the bus stop", "passing the bus
 * stop", "in the school pickup line", "near another bus stop", "near two taxi stands". A stop,
 * line or stand makes a place only after a place word and a word such as "the", so "I saw a truck
 * stop and turn left", "a car lines up" and "two of the cars stop" are road users that moved. The
 * parser and a reply's vehicle words both read places this one way.
 */
export function partOfAPlace(lower: string, start: number, end: number): boolean {
  const after = lower.slice(end);
  if (PLACE_NOUN_AFTER.test(after) || HYPHEN_PLACE_AFTER.test(after)) return true;
  const before = lower.slice(0, start);
  if (ONE_PLACE_OR_VERB_AFTER.test(after) && PLACE_BEFORE.test(before)) return true;
  const word = lower.slice(start, end);
  // The wider frame is for one road user's word ("the bus stop", "the cyclist route"), never many.
  if (MANY.test(word)) return false;
  const one = WIDE_ONE_AFTER.exec(after);
  const many = WIDE_MANY_AFTER.exec(after);
  const place =
    one && WIDE_BEFORE_ANY.test(before) ? one : many && WIDE_BEFORE_MANY.test(before) ? many : null;
  return place !== null && CLAUSE_VERB_AFTER.test(after.slice(place[0].length));
}

/**
 * Whether a stop, line or stand follows the party word at lower[..., end): it may be a place the
 * parser kept as a road user ("near the taxi stands", "next to the cab stands"), so a reply names
 * no kind for it ("A vehicle"), even where it is only what the road user did ("a truck stops").
 */
export function maybeAPlace(lower: string, end: number): boolean {
  return ANY_PLACE_OR_VERB_AFTER.test(lower.slice(end));
}

const SUFFIX =
  "(?:\\s+(?:road|rd|street|st|avenue|ave|av|boulevard|blvd|drive|dr|connector|parkway|pkwy|lane|ln|way))?";

/** Lowercases ASCII letters only, so character offsets never move. */
export function lowerSameLength(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Finds every corner street mention, longest spelling first, without overlaps. */
export function findStreets(text: string, corner: CornerLexicon): StreetHit[] {
  const lower = lowerSameLength(text);
  const spellings = corner.streets
    .flatMap((s) => s.variants.map((v, i) => ({ street: s, spelling: v, canonical: i === 0 })))
    .sort((a, b) => b.spelling.length - a.spelling.length);
  const hits: StreetHit[] = [];
  const taken = new Array<boolean>(text.length).fill(false);
  for (const { street, spelling, canonical } of spellings) {
    const re = new RegExp(`\\b${escapeRegex(spelling).replace(/ /g, "\\s+")}\\b${SUFFIX}`, "g");
    for (const m of lower.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.slice(start, end).some(Boolean)) continue;
      for (let i = start; i < end; i++) taken[i] = true;
      hits.push({
        streetId: street.id,
        name: street.name,
        heard: text.slice(start, end),
        start,
        end,
        variant: !canonical,
      });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Words before a street suffix that do not name a particular street. */
const GENERIC_BEFORE_SUFFIX = new Set([
  "the",
  "a",
  "an",
  "this",
  "that",
  "same",
  "next",
  "other",
  "my",
  "our",
  "your",
  "busy",
  "side",
  "main road",
  "across the",
  "one",
  "each",
  "every",
]);

/** Size and kind before a street suffix: "a large road", "a two-lane road". */
const SIZE_WORDS = new Set([
  "large",
  "big",
  "small",
  "wide",
  "narrow",
  "major",
  "residential",
  "two-lane",
  "four-lane",
  "one-way",
]);

/** Right before a size word: it describes a road, not a name ("a large road"). */
const DETERMINED =
  /\b(?:a|an|the|this|that|one|another|some|any|every|really|very|pretty|quite)\s+$/;

/** Words before "lane" that name a kind of lane, not a street: "the bike lane", "turn lane". */
const LANE_KINDS = new Set([
  "bike",
  "bus",
  "turn",
  "turning",
  "travel",
  "parking",
  "passing",
  "through",
  "center",
  "centre",
  "middle",
  "left",
  "right",
  "left-hand",
  "right-hand",
  "inside",
  "outside",
  "fast",
  "slow",
  "protected",
  "shared",
  "exit",
  "merge",
  "only",
]);

/** Words before "drive" that make it a verb, not a street: "drivers drive", "cars drive". */
const DRIVE_SUBJECTS = new Set([
  "i",
  "we",
  "you",
  "they",
  "people",
  "drivers",
  "cars",
  "who",
  "to",
  "and",
  "or",
  "will",
  "would",
  "can",
  "could",
  "should",
  "don't",
  "dont",
  "didn't",
  "never",
  "often",
  "always",
  "usually",
  "still",
]);

const NAMED_STREET =
  /\b([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*)?)\s+(road|rd|street|st|avenue|ave|boulevard|blvd|drive|dr|lane|ln|parkway|pkwy|highway|hwy|place|pl|court|ct|connector)\b/g;

/**
 * Named streets in the text that this corner does not have, for example
 * "main street" at Chastain Rd x Frey Rd. Lowercase, as heard.
 */
export function findUnknownStreets(text: string, corner: CornerLexicon): string[] {
  const lower = lowerSameLength(text);
  const known: { start: number; end: number }[] = [...findStreets(text, corner)];
  for (const landmark of corner.landmarks) {
    const re = new RegExp(
      `\\b${escapeRegex(lowerSameLength(landmark)).replace(/ /g, "\\s+")}\\b`,
      "g",
    );
    for (const m of lower.matchAll(re)) known.push({ start: m.index, end: m.index + m[0].length });
  }
  const out: string[] = [];
  for (const m of lower.matchAll(NAMED_STREET)) {
    const start = m.index;
    const end = start + m[0].length;
    if (known.some((k) => k.start < end && start < k.end)) continue;
    const words = m[1].split(/\s+/);
    const name = words[words.length - 1];
    const pair = words.join(" ");
    if (GENERIC_BEFORE_SUFFIX.has(name) || GENERIC_BEFORE_SUFFIX.has(pair)) continue;
    // The word lists below cover only a suffix spelled out ("lane", not "ln": no one writes
    // "bike ln"), and never a name: a capital mid-sentence ("from Major Avenue", "Will
    // Drive") or a capital suffix ("Major Avenue is where") in text that has both cases. A
    // size word names a kind of road only after "a", "the" or the like ("a major road", not
    // "on major avenue"), and "I" right after a word for leaving or entering a street names
    // one ("onto i drive"); a lane kind does not ("from left lane").
    const nameStart = start + m[1].length - name.length;
    const suffixStart = end - m[2].length;
    const cased = /[a-z]/.test(text) && /[A-Z]/.test(text);
    const midSentence = !/(?:^|[.!?])\s*$/.test(text.slice(0, nameStart));
    const named =
      cased &&
      name !== "i" &&
      ((/[A-Z]/.test(text[nameStart]) && midSentence) || /[A-Z]/.test(text[suffixStart]));
    const entering = /\b(?:from|onto|off|down|along|via)\s+$/.test(lower.slice(0, nameStart));
    const spelledOut = !/^(?:rd|st|ave|blvd|dr|ln|pkwy|hwy|pl|ct)$/.test(m[2]);
    if (!named && spelledOut) {
      if (SIZE_WORDS.has(name) && DETERMINED.test(lower.slice(0, nameStart))) continue;
      if (m[2] === "lane" && LANE_KINDS.has(name)) continue;
      if (m[2] === "drive" && DRIVE_SUBJECTS.has(name) && !entering) continue;
    }
    // Keep only the word right before the suffix, plus the suffix: "from main street" -> "main street".
    out.push(`${name} ${m[2]}`);
  }
  return out;
}

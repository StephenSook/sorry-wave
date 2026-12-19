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

/** After a party word, nouns that always make it part of a place: "the bus lane", "a bus station". */
const PLACE_NOUN_AFTER = /^[\s-]+(?:lanes?|shelters?|racks?|stations?|depots?|terminals?)\b/;
/** "Stop", "line" and "stand" after a hyphen: "the bus-stop". */
const HYPHEN_PLACE_AFTER = /^\s*-\s*(?:stops?|lines?|stands?)\b/;
/** One stop, line or stand: a place ("near the bus stop") or what a road user did ("saw a truck stop"). */
const ONE_PLACE_OR_VERB_AFTER = /^\s+(?:stop|line|stand)\b/;
/** Many: more often what a road user did ("the truck stops", "one of the cars lines up"). */
const MANY_PLACE_OR_VERB_AFTER = /^\s+(?:stops|lines|stands)\b/;
/**
 * Before a party word, words that put it in a place, always with "the", "a" or such between:
 * "near the", "passing the", "in the school". With none between, "approaching" and "passing" say
 * which road user ("the approaching truck stop and turn"), not where it was.
 */
const PLACE_BEFORE =
  /\b(?:near|at|by|in|inside|from|to|past|passing|passed|beyond|behind|beside|outside|across|into|onto|on|off|of|opposite|toward|towards|around|through|along|leaving|left|approaching|reaching)\s+(?:the|a|an|that|this|those|these|my|our|their|his|her)\s+(?:[a-z]+\s+)?$/;
/** Before a party word, a group it is one of: "one of the trucks", "a couple of cars". */
const GROUP_BEFORE =
  /\b(?:one|some|any|each|all|both|either|neither|most|many|several|few|none|two|three|four|five|couple|group|bunch|lot|line|row|pair)\s+of\s+(?:(?:the|a|an|those|these|my|our|their|his|her)\s+)?(?:[a-z]+\s+)?$/;

function afterAPlaceWord(lower: string, start: number): boolean {
  return PLACE_BEFORE.test(lower.slice(0, start));
}

/**
 * Whether the party word at lower[start, end) is part of a place, never a road user: "the bus
 * lane", "a bus station", "the bus-stop", "near the bus stop", "passing the bus stop", "in the
 * school pickup line". One stop, line or stand makes a place only after words such as "near
 * the", never after a group: "I saw a truck stop and turn left", "a car lines up" and "two of the
 * cars stop" are road users that moved. The parser and a reply's vehicle words both read places
 * this one way.
 */
export function partOfAPlace(lower: string, start: number, end: number): boolean {
  const after = lower.slice(end);
  if (PLACE_NOUN_AFTER.test(after) || HYPHEN_PLACE_AFTER.test(after)) return true;
  return (
    ONE_PLACE_OR_VERB_AFTER.test(after) &&
    afterAPlaceWord(lower, start) &&
    !GROUP_BEFORE.test(lower.slice(0, start))
  );
}

/**
 * Whether the party word may be part of a place the parser keeps as a road user: many stops,
 * lines or stands after words such as "near the" or "of the" ("near one of the taxi stands",
 * "one of the trucks stops"). The parser keeps it, since "the trucks stops" is far more often
 * what a truck did; a reply names no kind for it.
 */
export function maybeAPlace(lower: string, start: number, end: number): boolean {
  return MANY_PLACE_OR_VERB_AFTER.test(lower.slice(end)) && afterAPlaceWord(lower, start);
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

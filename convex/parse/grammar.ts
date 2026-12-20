// Near-miss grammar: turns what a person said about a near miss into word-level
// facts about one movement: the turn class, the streets named and their roles,
// the seat and the signal. It never decides legs or bearings: the geometry
// kernel alone maps these facts to legs and arcs (src/kernel/place.ts), so the
// two can never disagree. Pure functions with no network, shared by the browser
// (live arrow on partial words) and Convex (accounts.add re-parses the final
// text, and the server's parse is the one stored).
//
// The grammar only ever quotes movement words, street names, seat words,
// vehicle classes, signal and time-of-day words back as evidence. Names,
// plates, phone numbers and blame words are never evidence.
import {
  findStreets,
  findUnknownStreets,
  lowerSameLength,
  partOfAPlace,
  VEHICLE_WORDS,
  type CornerLexicon,
  type StreetHit,
  type Word,
} from "./lexicon";
import { moverBesideAPlace } from "./roadUsers";

export type Maneuver = "STRAIGHT" | "LEFT" | "RIGHT" | "U_TURN";

export type Seat = "walker" | "cyclist" | "driver";
export type PartyKind = "vehicle" | "cyclist" | "walker";
export type EvidenceRole =
  "maneuver" | "street" | "seat" | "party" | "signal" | "time" | "correction";

export interface Evidence {
  role: EvidenceRole;
  start: number;
  end: number;
  text: string;
  /** Inclusive word indexes, when the text came from streaming words. */
  words?: [number, number];
}

export interface Movement {
  kind: "movement";
  /** How the speaker was travelling. */
  seat: Seat;
  involved: "me" | "witness";
  /** Whose movement the arrow draws: the other party's when one is described. */
  mover: "other" | "self";
  movement: Maneuver;
  /** True when a spoken correction ("sorry, my right") changed the movement. */
  corrected: boolean;
  otherParty?: { kind: PartyKind; label: string };
  /** Street id the mover came along, when the words say so. */
  fromStreet?: string;
  /**
   * Which way the mover was going along fromStreet, in degrees from north, when the mover's own
   * words say so: "a car heading east on Roosevelt", "an eastbound car on Roosevelt".
   */
  heading?: number;
  /** Street id the mover turned onto, when the words say so. */
  toStreet?: string;
  /** Street id the speaker was crossing on foot. */
  crossedStreet?: string;
  /** Every corner street heard, in the order it was said. */
  streetsHeard: StreetHit[];
  onRed?: boolean;
  dayNight?: "day" | "night";
  evidence: Evidence[];
}

export interface Refusal {
  kind: "refusal";
  reason: "SAY_WHICH_STREET" | "NO_MOVEMENT";
  heard: string;
  unknownStreets?: string[];
}

export type ParseResult = Movement | Refusal;

interface Hit {
  start: number;
  end: number;
}

interface ManeuverHit extends Hit {
  maneuver: Maneuver;
  /** A sign's name ("no right on red"), kept only to mask shorter hits inside it. */
  sign?: boolean;
}

const TURN_VERBS =
  "(?:turn(?:s|ing|ed)?|mak(?:e|es|ing)|made|hang(?:s|ing)?|hung|tak(?:e|es|ing)|took|swing(?:s|ing)?|swung|hook(?:s|ed|ing)?|whip(?:s|ped|ping)?)";
const MODIFIER = "(?:(?:a|an)\\s+)?(?:(?:hard|quick|sharp|fast|wide|sudden)\\s+)?";

/**
 * After "left" or "left turn": words that make it a road feature, not a movement ("left turn
 * lane", "a left turn only lane"). The optional "turn" stops a shorter match ("took a left")
 * from slipping past "turn lane". "Only" counts only before a lane, a sign, an arrow, a signal
 * or the end of a phrase, so "turned left only inches from me" is still a turn.
 */
const NOT_A_TURN =
  "(?!(?:\\s+turn)?\\s+(?:(?:lanes?|signals?|arrows?|bays?|pockets?)\\b|only(?:\\s+(?:lanes?|signs?|arrows?|signals?)\\b|\\s*(?:[.,;:!?)\"']|$))))";

function turnPatterns(side: "right" | "left"): RegExp[] {
  return [
    new RegExp(
      `\\b${TURN_VERBS}\\s+${MODIFIER}${side}(?:[- ]hand)?(?:\\s+turn)?\\b${NOT_A_TURN}`,
      "g",
    ),
    // "Turned to the left" is a turn, but not "turned to the left to look at me".
    new RegExp(
      `\\b${TURN_VERBS}\\s+${MODIFIER}to\\s+the\\s+${side}(?:[- ]hand)?\\b(?!\\s+to\\s+(?:look|see|check|glance|face|watch|wave)\\b)${NOT_A_TURN}`,
      "g",
    ),
    new RegExp(`\\b${side}[- ]?(?:hand\\s+)?turn(?:s|ing|er)?\\b${NOT_A_TURN}`, "g"),
    new RegExp(`\\b${side}\\s+on\\s+(?:a\\s+)?red\\b`, "g"),
  ];
}

const MANEUVER_PATTERNS: [Maneuver, RegExp[]][] = [
  ["U_TURN", [/\bu[- ]?turn(?:s|ed|ing)?\b/g, /\bu-?ey\b/g, /\bpull(?:ed|ing|s)?\s+a\s+u\b/g]],
  ["RIGHT", turnPatterns("right")],
  ["LEFT", turnPatterns("left")],
  [
    "STRAIGHT",
    [
      /\b(?:go(?:es|ing)?|went|dr(?:ive|ives|iving|ove)|com(?:e|es|ing)|came|head(?:s|ing|ed)?|fl(?:y|ies|ying|ew)|speed(?:s|ing)?|sped|barrel(?:l?ed|l?ing)?|zoom(?:ed|ing)?|rac(?:e|ed|es|ing)|cruis(?:e|ed|es|ing)|ran|run(?:s|ning)?|shot|roll(?:s|ed|ing)?|blast(?:s|ed|ing)?)\s+(?:right\s+)?(?:straight|through|thru)\b/g,
      /\bran\s+(?:the\s+|a\s+)?(?:red(?:\s+light)?|light|stop\s*sign)\b/g,
      /\brunning\s+(?:the\s+|a\s+)?(?:red(?:\s+light)?|light|stop\s*sign)\b/g,
      /\bblew\s+(?:right\s+)?(?:through|thru|past)\b/g,
      /\bblew\s+(?:the\s+|a\s+)?(?:red(?:\s+light)?|light|stop\s*sign)\b/g,
      /\bblow(?:s|ing)?\s+(?:right\s+)?(?:through|thru|past)\b/g,
      /\bstraight\s+(?:through|across|ahead)\b/g,
    ],
  ],
];

/**
 * A turn named as a sign or a rule. "No right on red" and "no turn on red" are, unless a
 * correction word or the movement it corrects comes right before ("sorry, no, right on red",
 * "turned left no right on red") and no "sign" after. "No
 * left turn" is one only with a sign's words around it ("a no left turn sign", "there's no
 * U-turn"), since "a left, no, right turn" is a spoken correction.
 */
const SIGN_NAME =
  /(?<!\b(?:sorry|actually|wait|oops|correction|nope|i\s+mean|i\s+meant|left|right|straight)[\s,]*)\bno[- ](?:right|left|turns?)[- ]on[- ]red\b|\bno[- ](?:right|left|turns?)[- ]on[- ]red(?=\s+signs?\b)|\b(?:a|the|there's|theres|there\s+is|there\s+are|despite|says|posted)\s+["'\u2018\u201c]?no[- ](?:(?:right|left)[- ]turns?|u[- ]?turns?|turns?)\b|\bno[- ](?:(?:right|left)[- ]turns?|u[- ]?turns?|turns?)(?=["'\u2019\u201d]?\s+signs?\b)/g;

const CORRECTION =
  /\b(?:sorry|no|nope|wait|actually|correction|i\s+mean|i\s+meant)\b[\s,]*(?:it\s+was\s+|they\s+were\s+|he\s+was\s+|she\s+was\s+|i\s+mean\s+|i\s+meant\s+|my\s+)?(?:a\s+)?(?:turning\s+|going\s+|making\s+a\s+)?(left|right|straight|u[- ]?turn)\b/g;

/** Vehicle and party nouns, mapped to the kind of party they are. */
const PARTY_NOUNS: [RegExp, PartyKind][] = [
  // Built from the lexicon's list, which also gives the words a reply says for each.
  [new RegExp(`\\b(?:${[...VEHICLE_WORDS.keys()].join("|")})\\b`, "g"), "vehicle"],
  [/\b(?:cyclists?|bikers?|bicyclists?|someone\s+on\s+a\s+bike|scooter\s+riders?)\b/g, "cyclist"],
  [
    /\b(?:pedestrians?|peds|joggers?|runners?|kids?|woman|women|man|men|students?|person|people\s+walking)\b/g,
    "walker",
  ],
  // An unnamed person who turned or ran a light was driving more often than not.
  [/\b(?:somebody|someone|guy|dude|lady)\b/g, "vehicle"],
];

const SELF_SUBJECT = /\b(?:i|i'm|im|we|we're)\b|\bmy\s+(?:car|bike|bicycle|scooter)\b/g;

const SEAT_PATTERNS: [Seat, RegExp][] = [
  [
    "cyclist",
    /\b(?:(?:my|on\s+my)\s+(?:bike|bicycle|scooter|e-?bike|e-?scooter)|i\s+was\s+(?:biking|cycling|riding)|i\s+(?:biked|rode))\b/g,
  ],
  [
    "driver",
    /\b(?:i\s+was\s+driving|i\s+drove|i\s+was\s+behind\s+the\s+wheel|my\s+car|in\s+my\s+car)\b/g,
  ],
  [
    "walker",
    /\b(?:walk(?:ing|ed)?|cross(?:ing|ed)|crosswalk|on\s+foot|pedestrian|sidewalk|to\s+class)\b/g,
  ],
];

const ON_RED =
  /\b(?:on\s+(?:a\s+)?red|ran\s+(?:the\s+|a\s+)?red|red\s+light|through\s+(?:the\s+|a\s+)?red|running\s+(?:the\s+|a\s+)?red)\b/g;
const NIGHT = /\b(?:at\s+night|night(?:time)?|after\s+dark|dark|evening)\b/g;
const DAY = /\b(?:morning|afternoon|daytime|during\s+the\s+day|noon|lunch(?:time)?)\b/g;
const WITNESS = /\b(?:i\s+saw|i\s+watched|i\s+seen|we\s+saw)\b/g;
const ME_OBJECT =
  /\b(?:hit|clipped|clip|ran\s+over|run\s+over|missed|almost\s+got|nearly\s+got)\s+(?:me|us)\b|\b(?:front\s+of|right\s+at|into)\s+(?:me|us|my)\b|\bi\s+(?:was|got)\s+(?:almost|nearly)\b/g;

/** A street abbreviation or a lone initial right before a period. */
const ABBREVIATION = /\b(?:[a-z]|st|ave|av|rd|blvd|dr|ln|pl|ct|sq|pkwy|hwy|mass|conn|penn|mt|ft)$/i;
/** A word that carries a street name on past such a period: "Mass. Ave", "1st St. NE". */
const STREET_WORD =
  /^\s+(?:st|street|ave|avenue|av|rd|road|blvd|boulevard|dr|drive|ln|lane|pl|place|ct|court|pkwy|parkway|hwy|highway|[nsew]|ne|nw|se|sw|north|south|east|west|northeast|northwest|southeast|southwest)\b/i;

/** Words that open a sentence, even typed in lowercase: "a BMW turned", "he turned". */
const SENTENCE_OPENER =
  /^\s+(?:a|an|the|i|we|they|he|she|it|you|my|our|their|his|her|its|this|that|these|those|there|one|someone|somebody|some|another)\b/;

/**
 * The text in lowercase, the same length, with each period that sits inside a sentence turned
 * into a space, so any period left ends a sentence. A period sits inside one when it is part of
 * a corner street's name ("N. Capitol St"), or follows a street abbreviation or a lone initial
 * and a street word comes next ("Mass. Ave", "1st St. NE") or, in text with both capitals and
 * lowercase, a lowercase word comes next ("on Halsted St. made a left"). A lowercase word that
 * opens a sentence ("on Frey Rd. a BMW turned") still ends it, and lowercase speech gives no
 * such sign, so there "frey rd. suddenly" ends the sentence.
 */
function sentenceLower(text: string, corner?: CornerLexicon): string {
  const chars = lowerSameLength(text).split("");
  const cased = /[a-z]/.test(text) && /[A-Z]/.test(text);
  const streets = corner ? findStreets(text, corner) : [];
  for (const m of text.matchAll(/\./g)) {
    const i = m.index;
    const after = text.slice(i + 1);
    const inside =
      streets.some((s) => s.start < i && i < s.end) ||
      (ABBREVIATION.test(text.slice(Math.max(0, i - 12), i)) &&
        (STREET_WORD.test(after) ||
          (cased && /^\s+[a-z]/.test(after) && !SENTENCE_OPENER.test(after))));
    if (inside) chars[i] = " ";
  }
  return chars.join("");
}

/** Words and punctuation that end a clause when looking back for a subject. */
const CLAUSE_BREAK = /[,;.!?]|\b(?:when|while|as|but|because|then|so)\b/g;

/** A sentence end. */
const SENTENCE_BREAK = /[.;!?]/g;

/** Spoken corrections ("sorry, right"), not counting a sign's name ("no right on red"). */
function correctionsIn(lower: string): RegExpExecArray[] {
  const signs = allMatches(lower, SIGN_NAME);
  return allMatches(lower, CORRECTION).filter(
    (c) =>
      !signs.some((s) => s.index <= c.index && c.index < s.index + s[0].length) &&
      // "with no left turn signal" names a missing signal, not a correction.
      !/^(?:\s+turn)?(?:\s+only)?\s+(?:lanes?|signals?|arrows?|bays?|pockets?|signs?)\b/.test(
        lower.slice(c.index + c[0].length),
      ),
  );
}

/** Every match of re in text. A fresh RegExp each call, so no lastIndex is shared. */
function allMatches(text: string, re: RegExp): RegExpExecArray[] {
  const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
  return [...text.matchAll(new RegExp(re.source, flags))];
}

function overlaps(a: Hit, b: Hit): boolean {
  return a.start < b.end && b.start < a.end;
}

function findManeuvers(lower: string): ManeuverHit[] {
  const raw: ManeuverHit[] = [];
  for (const [maneuver, patterns] of MANEUVER_PATTERNS) {
    for (const re of patterns) {
      for (const m of allMatches(lower, re)) {
        raw.push({ maneuver, start: m.index, end: m.index + m[0].length });
      }
    }
  }
  // A sign's name is not a movement: "a no right on red sign", "needs a no left turn".
  for (const m of allMatches(lower, SIGN_NAME)) {
    raw.push({ maneuver: "STRAIGHT", start: m.index, end: m.index + m[0].length, sign: true });
  }
  // Longest first, then earliest, and drop overlapping shorter hits.
  raw.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: ManeuverHit[] = [];
  for (const h of raw) if (!kept.some((k) => overlaps(k, h))) kept.push(h);
  return kept
    .filter((h) => !h.sign && !NEGATED.test(lower.slice(Math.max(0, h.start - 24), h.start)))
    .sort((a, b) => a.start - b.start);
}

/**
 * Right before a movement's words: it did not happen ("didn't turn left", "without turning").
 * "Didn't just turn right, it swung wide" says how it turned, so "just" does not count.
 */
const NEGATED =
  /\b(?:not|never|no|without|[a-z]+n['\u2019]t|didnt|dont|doesnt|wasnt|werent|wont|cant|couldnt|wouldnt)\s+(?:(?:even|ever|really|actually)\s+)?$/;

/** The movements the grammar reads in a piece of text, in the order they appear. */
export function maneuversIn(text: string): Maneuver[] {
  return findManeuvers(sentenceLower(text)).map((h) => h.maneuver);
}

interface Subject {
  mover: "self" | "other";
  party?: Evidence;
  /** Where the subject's word ends in the text. */
  end?: number;
}

/**
 * The speaker's own people, who are never the subject: "my kids", "our two kids". A vehicle is
 * still one ("my bus turned right"), as is "my car" through SELF_SUBJECT.
 */
const MY_OWN =
  /\b(?:my|our)\s+(?:(?:two|three|four|both|little|small|young|old|new|own|parked|rental|work|family)\s+)?$/;
/** Someone else, not named: "he", "she", "they". */
const SOMEONE_ELSE = /\b(?:he|she|they)\b/g;

/** The latest subject in lower[from, to), or undefined when the span names none. */
function lastSubject(lower: string, from: number, to: number): Subject | undefined {
  const clauseStart = from;
  // Match on the rest of the text, so a lookahead can see past `to` ("the bus lane").
  const before = lower.slice(from);
  const inSpan = (m: RegExpExecArray) => m.index + m[0].length <= to - from;
  let best: { end: number; mover: "self" | "other"; party?: Evidence } | undefined;
  const selves = allMatches(before, SELF_SUBJECT).filter(inSpan);
  for (const m of selves) {
    const end = m.index + m[0].length;
    if (!best || end >= best.end) best = { end, mover: "self" };
  }
  for (const m of allMatches(before, SOMEONE_ELSE).filter(inSpan)) {
    const end = m.index + m[0].length;
    if (!best || end >= best.end) best = { end, mover: "other" };
  }
  for (const [re, kind] of PARTY_NOUNS) {
    for (const m of allMatches(before, re).filter(inSpan)) {
      const end = m.index + m[0].length;
      // A place, not a road user: "near the bus stop", "a bike rack".
      if (partOfAPlace(lower, from + m.index, from + end)) continue;
      if (kind !== "vehicle" && MY_OWN.test(before.slice(0, m.index))) continue;
      // "My car" is the speaker, not a second car.
      if (selves.some((sm) => sm.index <= m.index && end <= sm.index + sm[0].length)) continue;
      if (!best || end >= best.end) {
        const start = clauseStart + m.index;
        best = {
          end,
          mover: "other",
          party: {
            role: "party",
            start,
            end: start + m[0].length,
            text: kind, // replaced with the original text by the caller
          },
        };
      }
    }
  }
  return best ? { mover: best.mover, party: best.party, end: from + best.end } : undefined;
}

/**
 * Who did the maneuver at this hit: the nearest subject before it in the same clause. A
 * clause that opens on the maneuver after a comma ("I was driving on Chastain, turning
 * right") borrows the subject of the clause before it.
 */
function subjectOf(lower: string, hit: Hit): Subject {
  return namedSubjectOf(lower, hit) ?? { mover: "other" };
}

/** subjectOf, but undefined when no subject is named rather than assuming someone else. */
function namedSubjectOf(lower: string, hit: Hit): Subject | undefined {
  const breaks = allMatches(lower.slice(0, hit.start), CLAUSE_BREAK);
  const last = breaks[breaks.length - 1];
  const clauseStart = last ? last.index + last[0].length : 0;
  const own = lastSubject(lower, clauseStart, hit.start);
  if (own) return own;
  if (last && last[0] === "," && lower.slice(clauseStart, hit.start).trim() === "") {
    const prev = breaks[breaks.length - 2];
    const prevStart = prev ? prev.index + prev[0].length : 0;
    return lastSubject(lower, prevStart, last.index);
  }
  return undefined;
}

/** Where hit's own clause starts. */
function clauseStartOf(lower: string, hit: Hit): number {
  const breaks = allMatches(lower.slice(0, hit.start), CLAUSE_BREAK);
  const last = breaks[breaks.length - 1];
  return last ? last.index + last[0].length : 0;
}

/** The same road user: the speaker both times, or the same named party. */
function sameSubject(a: Subject | undefined, b: Subject | undefined): boolean {
  if (!a || !b || a.mover !== b.mover) return false;
  return a.mover === "self" || (a.party !== undefined && a.party.start === b.party?.start);
}

function partyKind(text: string): PartyKind {
  for (const [re, kind] of PARTY_NOUNS) if (allMatches(text, re).length > 0) return kind;
  return "vehicle";
}

type StreetRole = "from" | "off" | "to" | "on" | "along" | "crossed" | "at";

/** A verb for leaving a street, then the word: "coming off", "pulled out of", "pull out of". */
const LEAVING =
  "(?:come|coming|came|pull|pulling|pulled|back|backing|backed|turning|drive|driving|drove|ride|riding|rode|go|going|get|getting|got)\\s+(?:off(?:\\s+of)?|out\\s+of)\\s+(?:the\\s+)?";
/** The words before LEAVING that tie it to its subject: "was", "had just", "that came". */
const AUX = "(?:(?:was|were|had|just|had\\s+just)\\s+)?";
/** The speaker leaving a street: "I was pulling out of Chastain", "we came off of Frey". */
const SELF_LEAVING = new RegExp(`\\b(?:i|we)\\s+${AUX}${LEAVING}$`);
/** Directly after the party it belongs to: "a car coming off", "a car that came off". */
const PARTY_LEAVING = new RegExp(`^\\s+(?:(?:that|which|who)\\s+)?${AUX}${LEAVING}$`);
/** A compass heading: "north", "southbound", "SE", "NB". */
const HEADING =
  "(?:(?:north|south)(?:east|west)?(?:bound)?|(?:east|west)(?:bound)?|n|s|e|w|ne|nw|se|sw|nb|sb|eb|wb)";
/**
 * Between a party and the street it came along: "a car on Frey", "cars heading SE on Frey",
 * "drivers coming down Frey", "trucks that are going north on Frey". Group 1 is the heading.
 */
const PARTY_ALONG = new RegExp(
  `^\\s+(?:(?:that|which|who)\\s+)?(?:(?:is|are|was|were)\\s+)?(?:(?:heading|headed|going|coming|traveling|travelling|driving|riding|biking|moving|proceeding)\\s+)?(?:(${HEADING})\\s+)?(?:on|along|down|up)\\s+(?:the\\s+)?$`,
);
/** A heading said with "bound": bare "east" can be a place ("east of Halsted"), these cannot. */
const BOUND = "(?:(?:north|south)(?:east|west)?bound|(?:east|west)bound|nb|sb|eb|wb)";
/** Right before the mover's own word: "an eastbound car on Roosevelt". */
const BOUND_BEFORE_PARTY = new RegExp(`\\b(${BOUND})\\s+$`);
/**
 * Right after the street the mover came along, before the turn: "a car on Roosevelt heading
 * east turned left", "a car on Roosevelt, eastbound, turned left". Not a place: "going east of
 * Halsted".
 */
const HEADING_AFTER = new RegExp(
  `^[\\s,]+(?:(?:heading|headed|going|traveling|travelling|driving|riding|biking|moving|proceeding)\\s+(${HEADING})|(${BOUND}))\\b`,
);
/** The speaker on a street, right before it: "I was on Roosevelt", "we were driving down Frey". */
const SELF_ON = new RegExp(
  `\\b(?:i|we)\\s+(?:(?:was|were|am|are)\\s+)?(?:(?:heading|headed|going|coming|traveling|travelling|driving|riding|biking|walking|moving|proceeding)\\s+)?(?:on|along|down|up)\\s+(?:the\\s+)?$`,
);
/** The speaker's own heading, right before the street: "I was driving east on Roosevelt". */
const SELF_HEADING = new RegExp(
  `\\b(?:i|we)\\s+(?:(?:was|were|am|are)\\s+)?(?:(?:heading|headed|going|coming|traveling|travelling|driving|riding|biking|walking|moving|proceeding)\\s+)?(${HEADING})\\s+(?:on|along|down|up)\\s+(?:the\\s+)?$`,
);
const HEADING_DEG: Record<string, number> = {
  n: 0,
  north: 0,
  nb: 0,
  ne: 45,
  northeast: 45,
  e: 90,
  east: 90,
  eb: 90,
  se: 135,
  southeast: 135,
  s: 180,
  south: 180,
  sb: 180,
  sw: 225,
  southwest: 225,
  w: 270,
  west: 270,
  wb: 270,
  nw: 315,
  northwest: 315,
};

/** Degrees from north for a heading word: "east" and "eastbound" are both 90. */
function headingDeg(word: string | undefined): number | undefined {
  return word === undefined ? undefined : HEADING_DEG[word.replace(/bound$/, "")];
}
/**
 * Any compass word, whoever it is about: "west", "eastbound", "SE", "nb". A short form counts
 * as a word of its own, not inside "it's".
 */
const COMPASS_WORD =
  /(?<![\w'\u2019])(?:(?:north|south)(?:east|west)?(?:bound)?|(?:east|west)(?:bound)?|n|s|e|w|ne|nw|se|sw|nb|sb|eb|wb)(?![\w'\u2019])/g;
/** A compass word that is part of a street's address, right before its name: "South Halsted". */
const ADDRESS_PREFIX = /\b(?:north|south|east|west|n|s|e|w)\.?\s+$/;
/**
 * Words that doubt, deny or offer a choice anywhere in the story: "no", "not", "nope", "oops",
 * "or", "maybe", "I think", "the other way", "oncoming", "backwards", "wasn't".
 */
const DOUBT =
  /\b(?:no|nope|nah|not|never|oops|whoops|backwards?|reversed?|other|opposite|oncoming|opposing|wrong|either|both|whichever|maybe|probably|possibly|perhaps|think|thought|guess|unsure|sure|or|(?:is|are|was|were|do|does|did|ca|could|would|wo|had|have|has)n['\u2019]?t)\b/;
/**
 * Words that take back what came before them: "sorry, west", "I mean", "wait", "actually",
 * "or rather". Not "sorry for the long story".
 */
const TAKE_BACK =
  /\b(?:sorry(?!\s+(?:for|about|to|if|that)\b)|i\s+mean|i\s+meant|actually|wait|scratch\s+that|take\s+that\s+back|correction)\b/;
/**
 * Between the street (and a heading said after it) and the turn's own words: nothing but "and",
 * "and it", and the turn's verb when its words leave it out ("made a U-turn", "went straight").
 */
const STREET_TO_TURN =
  /^\s*(?:and\s+(?:(?:it|i|we)\s+)?)?(?:(?:made|makes|make|making|did|does|do|doing|pulled|pulls|pulling|went|goes|go|going|drove|drives|driving|came|comes|coming|kept|keeps|keep|keeping)\s+(?:an?\s+)?)?$/;

/** The road users named in lower[from, to): the speaker, other people and parties. */
function roadUsersIn(lower: string, from: number, to: number) {
  const span = lower.slice(from, to);
  const selves = allMatches(span, SELF_SUBJECT);
  const parties: number[] = [];
  for (const [re] of PARTY_NOUNS) {
    for (const m of allMatches(span, re)) {
      const start = from + m.index;
      const end = start + m[0].length;
      if (partOfAPlace(lower, start, end)) continue;
      // "My car" is the speaker.
      if (selves.some((sm) => sm.index <= m.index && m.index < sm.index + sm[0].length)) continue;
      parties.push(start);
    }
  }
  return { selves: selves.length, others: allMatches(span, SOMEONE_ELSE).length, parties };
}

/**
 * A heading stands only in the plainest telling, since a wrong one places the report on the
 * wrong approach without asking, and asking is always safe. It stands when the mover is the
 * only road user named in the turn's own clause before the turn
 * ("a car nearly hit a cyclist heading east on Roosevelt and turned left" names two); it is the
 * only compass word in the words, a street's address prefix aside ("no west", "east to west",
 * "SE or NW" name two); no word doubts, denies or offers a choice ("not sure", "nope", "or",
 * "the other way", "oncoming"); and nothing after it takes it back ("sorry, I mean").
 */
function headingStands(
  lower: string,
  streets: readonly StreetHit[],
  turn: { hit: Hit; mover: "self" | "other"; partyStart: number | undefined },
  at: number,
): boolean {
  const users = roadUsersIn(lower, clauseStartOf(lower, turn.hit), turn.hit.start);
  const onlyTheMover =
    users.others === 0 &&
    (turn.mover === "self"
      ? users.selves > 0 && users.parties.length === 0
      : users.selves === 0 && users.parties.join() === String(turn.partyStart));
  if (!onlyTheMover) return false;
  // Street names, with a compass word right before one ("South Halsted", "W Roosevelt"),
  // name a street, not a way anyone went.
  let rest = lower;
  for (const s of streets) {
    const prefix = ADDRESS_PREFIX.exec(rest.slice(0, s.start));
    const from = prefix ? s.start - prefix[0].length : s.start;
    rest = rest.slice(0, from) + " ".repeat(s.end - from) + rest.slice(s.end);
  }
  if (allMatches(rest, COMPASS_WORD).length !== 1) return false;
  if (DOUBT.test(rest)) return false;
  return !TAKE_BACK.test(lower.slice(at));
}
/** Directly after the turn's own words: "turned right off Chastain". */
const TURNED_OFF = /^\s+(?:off(?:\s+of)?|out\s+of)\s+(?:the\s+)?$/;
/** Between the turn's words and its street: "made a left from Chastain". */
const FROM_AFTER_TURN = /^[\s,]*from\s+(?:the\s+)?$/;
/** Between a "from" street and the turn's words: "from Chastain turned right". */
const FROM_BEFORE_TURN = /^\s+(?:(?:was|were|is|are|had|has|just|then|suddenly|also)\s+)*$/;
/** Right after a spoken correction: "sorry, right onto Frey", "sorry, right turn on Frey". */
const CORRECTED_ONTO = /^[\s,]*(?:turn\s+)?(?:on|onto|into|on\s+to)\s+(?:the\s+)?$/;
/** Right after a spoken correction: "sorry, right off Frey". */
const CORRECTED_OFF = /^[\s,]*(?:turn\s+)?(?:off(?:\s+of)?|out\s+of)\s+(?:the\s+)?$/;

function streetRole(lower: string, hit: StreetHit): StreetRole {
  const before = lower.slice(Math.max(0, hit.start - 32), hit.start);
  if (/\b(?:crossing|across|cross|crossed)\s+(?:the\s+)?$/.test(before)) return "crossed";
  if (/\bfrom\s+(?:the\s+)?$/.test(before)) return "from";
  if (/\b(?:off(?:\s+of)?|out\s+of)\s+(?:the\s+)?$/.test(before)) return "off";
  if (/\b(?:onto|into|on\s+to)\s+(?:the\s+)?$/.test(before)) return "to";
  if (/\b(?:down|up|along)\s+(?:the\s+)?$/.test(before)) return "along";
  if (/\bon\s+(?:the\s+)?$/.test(before)) return "on";
  return "at";
}

/**
 * The corner streets this text names right after a word that says the mover came along
 * them ("from Frey", "on Frey", "down Frey"). A bare mention ("at Frey and Chastain") or a
 * street turned onto or crossed is not one.
 */
export function approachStreetsIn(text: string, corner: CornerLexicon): string[] {
  const lower = sentenceLower(text, corner);
  return findStreets(text, corner)
    .filter((s) => ["from", "on", "along"].includes(streetRole(lower, s)))
    .map((s) => s.streetId);
}

/**
 * The streets in approachStreetsIn that belong to whoever made this movement: the street's
 * subject is the movement's named subject, and, as in parseFinal, someone else's movement
 * wins over the speaker's. "I was going down Frey and somebody turning left" gives Frey to
 * the speaker, not to the left turn, so it returns nothing for LEFT.
 */
export function approachStreetsFor(
  text: string,
  corner: CornerLexicon,
  movement: Maneuver,
): string[] {
  const lower = sentenceLower(text, corner);
  const attributed = findManeuvers(lower).map((hit) => ({
    hit,
    subject: namedSubjectOf(lower, hit),
  }));
  const someoneElse = attributed.some((a) => a.subject?.mover !== "self");
  const movers = attributed
    .filter((a) => a.hit.maneuver === movement)
    .filter((a) => !someoneElse || a.subject?.mover !== "self")
    .map((a) => a.subject);
  return findStreets(text, corner)
    .filter((s) => ["from", "on", "along"].includes(streetRole(lower, s)))
    .filter((s) => movers.some((m) => sameSubject(m, namedSubjectOf(lower, s))))
    .map((s) => s.streetId);
}

function firstMatch(lower: string, re: RegExp): Hit | undefined {
  const m = allMatches(lower, re)[0];
  return m ? { start: m.index, end: m.index + m[0].length } : undefined;
}

function evidenceOf(text: string, role: EvidenceRole, hit: Hit): Evidence {
  return { role, start: hit.start, end: hit.end, text: text.slice(hit.start, hit.end) };
}

function toManeuver(word: string): Maneuver {
  if (word === "left") return "LEFT";
  if (word === "right") return "RIGHT";
  if (word === "straight") return "STRAIGHT";
  return "U_TURN";
}

/** A crossing on foot or by car, and the street the crosser came along. */
interface Crossing {
  hit: ManeuverHit;
  fromStreet: string;
}

/**
 * Someone crossing one street along another, which goes straight: "a pedestrian crossing
 * Massachusetts at 7th", "trying to cross Ellicott on the west side of Wisconsin", "cyclists
 * cross Charlesgate East along Comm Ave", "cars on Quincy trying to cross Kansas". Only the
 * verb counts, not "across": "a crosswalk across Georgia at Missouri" is a request, not a
 * movement.
 */
/**
 * In the crossing's own clause, words that say no crossing happened: "waiting for the light to
 * cross", "I didn't even cross", "never cross", "about to cross", "so I could cross".
 */
const NOT_CROSSED =
  /\b(?:afraid|scared|unable|about\s+to|never|not|no|[a-z]+n['\u2019]t|wasnt|werent|isnt|arent|dont|doesnt|didnt|cant|cannot|couldnt|wont|wouldnt|wait(?:s|ed|ing)?|could|can|would|might|will|should)\b/;

function crossingAlong(lower: string, streets: StreetHit[]): Crossing | undefined {
  for (const [i, crossed] of streets.entries()) {
    const verb = /\bcross(?:es|ing|ed)?\s+(?:the\s+)?$/.exec(
      lower.slice(Math.max(0, crossed.start - 24), crossed.start),
    );
    if (!verb) continue;
    const verbStart = crossed.start - verb[0].length;
    const hit: ManeuverHit = { maneuver: "STRAIGHT", start: verbStart, end: crossed.start };
    const crosser = namedSubjectOf(lower, hit);
    // The crosser's own words, after its subject: "pedestrians trying to cross" is not undone
    // by "the signal isn't visible to" before it.
    const clauseStart = clauseStartOf(lower, hit);
    const own = lower.slice(Math.max(clauseStart, crosser?.end ?? 0), verbStart);
    if (NOT_CROSSED.test(own)) continue;
    const along = streets
      .slice(i + 1)
      .find(
        (s) =>
          s.streetId !== crossed.streetId &&
          /^\s+(?:at|along|on|from|on\s+the\s+(?:north|south|east|west)\s+side\s+of)\s+(?:the\s+)?$/.test(
            lower.slice(crossed.end, s.start),
          ),
      );
    if (along) return { hit, fromStreet: along.streetId };
    // Before the verb, a street the same road user was on or came from. When the crossing's
    // clause names no one ("cars on Quincy miss walkers when trying to cross Kansas"), the
    // earlier subject carries on; when it names someone ("he", "a cyclist"), the street must be
    // theirs by name. Two such streets ("walking along Frey watching traffic from Barrett
    // Lakes") leave the approach unknown.
    const on = streets.slice(0, i).filter((s) => {
      if (s.streetId === crossed.streetId) return false;
      if (!["on", "from", "along"].includes(streetRole(lower, s))) return false;
      if (verbStart - s.end > 60) return false;
      if (allMatches(lower, SENTENCE_BREAK).some((b) => b.index >= s.end && b.index < verbStart)) {
        return false;
      }
      return crosser === undefined || sameSubject(crosser, namedSubjectOf(lower, s));
    });
    if (new Set(on.map((s) => s.streetId)).size === 1) return { hit, fromStreet: on[0].streetId };
  }
  return undefined;
}

/** Parses one finished account. The server stores this result, never the client's claim. */
export function parseFinal(text: string, corner: CornerLexicon): ParseResult {
  const lower = sentenceLower(text, corner);
  const unknownStreets = findUnknownStreets(text, corner);
  if (unknownStreets.length > 0) {
    return { kind: "refusal", reason: "SAY_WHICH_STREET", heard: text, unknownStreets };
  }

  const maneuvers = findManeuvers(lower);
  // With no turn or straight word, a crossing along a named street is the movement.
  const crossing =
    maneuvers.length === 0 ? crossingAlong(lower, findStreets(text, corner)) : undefined;
  if (crossing) maneuvers.push(crossing.hit);
  if (maneuvers.length === 0) return { kind: "refusal", reason: "NO_MOVEMENT", heard: text };

  const evidence: Evidence[] = [];
  const attributed = maneuvers.map((h) => ({ hit: h, ...subjectOf(lower, h) }));
  // Competing paths draw nothing: named road users turning both left and right ("cars
  // trying to turn left, or cars turning right"), or a turn "left or right" ("making a left or
  // a right"), but not "looking left or right". A spoken correction ("left, sorry, right") is
  // one movement, not two, and a turn in a later sentence ("The driver turned right into a
  // lot a block later") is another moment.
  const sentenceOf = (at: number): number =>
    allMatches(lower, SENTENCE_BREAK).filter((b) => b.index < at).length;
  const bothWays = attributed.some(
    (a) =>
      a.party &&
      a.hit.maneuver === "LEFT" &&
      attributed.some(
        (b) =>
          b.party &&
          b.hit.maneuver === "RIGHT" &&
          sentenceOf(a.hit.start) === sentenceOf(b.hit.start),
      ),
  );
  const eitherWay = allMatches(
    lower,
    new RegExp(
      `\\b${TURN_VERBS}\\s+(?:to\\s+the\\s+)?(?:a\\s+)?(?:left|right)\\s+or\\s+(?:to\\s+the\\s+)?(?:a\\s+)?(?:right|left)\\b`,
      "g",
    ),
  ).some(
    // "without turning left or right" and "couldn't turn left or right" name neither.
    (m) => !NEGATED.test(lower.slice(Math.max(0, m.index - 24), m.index)),
  );
  if (correctionsIn(lower).length === 0 && (eitherWay || bothWays)) {
    return { kind: "refusal", reason: "NO_MOVEMENT", heard: text };
  }
  const chosen = attributed.find((a) => a.mover === "other") ?? attributed[0];
  let movement = chosen.hit.maneuver;
  evidence.push(evidenceOf(text, "maneuver", chosen.hit));

  let corrected = false;
  const corrections = correctionsIn(lower).filter((m) => m.index >= chosen.hit.end);
  const latest = corrections[corrections.length - 1];
  // A correction after someone else's own movement is theirs: in "A truck turned left. I turned
  // right, sorry, left", the speaker corrects their own turn, not the truck's. "He" or the same
  // word again ("a driver ... the driver") is the same road user.
  const partyWords = (p: Evidence | undefined) => p && lower.slice(p.start, p.end);
  const lastCorrection =
    latest &&
    !attributed.some(
      (a) =>
        a.hit.start >= chosen.hit.end &&
        a.hit.end <= latest.index &&
        (a.mover !== chosen.mover ||
          (a.party !== undefined &&
            chosen.party !== undefined &&
            partyWords(a.party) !== partyWords(chosen.party))),
    )
      ? latest
      : undefined;
  // Where the turn's own words end: at a spoken correction when there is one.
  const turnEnd = lastCorrection ? lastCorrection.index + lastCorrection[0].length : chosen.hit.end;
  if (lastCorrection) {
    const fixed = toManeuver(lastCorrection[1].replace(/[- ]/g, ""));
    corrected = fixed !== movement;
    movement = fixed;
    evidence.push(
      evidenceOf(text, "correction", {
        start: lastCorrection.index,
        end: lastCorrection.index + lastCorrection[0].length,
      }),
    );
  }

  let otherParty: Movement["otherParty"];
  if (chosen.party) {
    // Only the name below can differ from chosen.party: the streets still read from that.
    const spanOf = (c: RegExpExecArray) => ({ start: c.index, end: c.index + c[0].length });
    const named =
      moverBesideAPlace(lower, clauseStartOf(lower, chosen.hit), chosen.hit, chosen.party, {
        corrections: correctionsIn(lower).map(spanOf),
        applied: lastCorrection && spanOf(lastCorrection),
        streets: findStreets(text, corner),
      }) ?? chosen.party;
    const label = text.slice(named.start, named.end);
    otherParty = { kind: partyKind(lowerSameLength(label)), label: label.toLowerCase() };
    evidence.push(evidenceOf(text, "party", named));
  }

  let seat: Seat = "walker";
  for (const [s, re] of SEAT_PATTERNS) {
    const hit = firstMatch(lower, re);
    if (hit) {
      seat = s;
      evidence.push(evidenceOf(text, "seat", hit));
      break;
    }
  }

  const witness = firstMatch(lower, WITNESS);
  const me = firstMatch(lower, ME_OBJECT);
  const involved: Movement["involved"] = witness && !me ? "witness" : "me";

  const streetsHeard = findStreets(text, corner);
  let fromStreet: string | undefined;
  let toStreet: string | undefined;
  let crossedStreet: string | undefined;
  const turning = movement === "LEFT" || movement === "RIGHT";
  const party = chosen.party;
  // Streets left behind ("off", "out of"): the one right after the turn's own words is the
  // surest, then one the mover's own words say they left. They count only when no other
  // word placed the mover.
  let leftAfterTurn: string | undefined;
  let leftBefore: string | undefined;
  // The street named right after a spoken correction ("left, sorry, right onto Frey").
  let correctedTo: string | undefined;
  const afterCorrection = (s: StreetHit, re: RegExp): boolean =>
    lastCorrection !== undefined && s.start >= turnEnd && re.test(lower.slice(turnEnd, s.start));
  // "From" next to the turn's own words: "made a left from Chastain", "another one from
  // Chastain turned right", "I came from Frey then turned left".
  let fromTurn: string | undefined;
  // The mover's heading, said in the same words that made a street its fromStreet, by or about
  // whoever made the turn: between the party that turned and its street, right before that
  // party, the speaker's own "I was driving east on" when the speaker turned, or right after
  // the mover's own street and before the turn. Another road user's heading never counts:
  // in "an oncoming car on Roosevelt heading east almost hit me as I turned left", the car's
  // way is not the speaker's.
  let heading: { street: string; deg: number; at: number } | undefined;
  const headingSaid = (s: StreetHit, along: RegExpExecArray | null) => {
    const found = (offset: number, m: RegExpExecArray | null | undefined, ...groups: number[]) => {
      if (!m) return undefined;
      const word = groups.map((g) => m[g]).find((w) => w !== undefined);
      const deg = headingDeg(word);
      if (word === undefined || deg === undefined) return undefined;
      // The word on its own: indexOf("e") would find the "e" inside "heading".
      const inMatch = m[0].search(new RegExp(`(?<![a-z])${word}(?![a-z])`));
      return { street: s.streetId, deg, at: offset + m.index + inMatch };
    };
    if (s.end > chosen.hit.start) return undefined;
    const gap = lower.slice(s.end, chosen.hit.start);
    const partyAt = party ? Math.max(0, party.start - 24) : 0;
    const selfAt = Math.max(0, s.start - 64);
    const before = lower.slice(selfAt, s.start);
    // A party is only ever someone else, never the speaker.
    const partyTurned = party !== undefined && along !== null;
    const selfOn = chosen.mover === "self" && (SELF_ON.test(before) || SELF_HEADING.test(before));
    const after = partyTurned || selfOn ? HEADING_AFTER.exec(gap) : null;
    // Nothing but "and" between the street, or a heading said right after it, and the turn:
    // "the eastbound car on Roosevelt stopped and the one across from it turned left" and
    // "I was on Roosevelt, eastbound lanes were blocked, so I turned" give no heading.
    if (!STREET_TO_TURN.test(after ? gap.slice(after[0].length) : gap)) return undefined;
    return (
      (partyTurned && party ? found(party.end, along, 1) : undefined) ??
      (partyTurned && party
        ? found(partyAt, BOUND_BEFORE_PARTY.exec(lower.slice(partyAt, party.start)), 1)
        : undefined) ??
      (chosen.mover === "self" ? found(selfAt, SELF_HEADING.exec(before), 1) : undefined) ??
      found(s.end, after, 1, 2)
    );
  };
  const moverNamed = namedSubjectOf(lower, chosen.hit);
  for (const s of streetsHeard) {
    evidence.push({ role: "street", start: s.start, end: s.end, text: s.heard });
    const role = streetRole(lower, s);
    if (afterCorrection(s, CORRECTED_ONTO)) correctedTo ??= s.streetId;
    if (role === "from") {
      const owner = namedSubjectOf(lower, s);
      if (
        (s.start >= chosen.hit.end && FROM_AFTER_TURN.test(lower.slice(chosen.hit.end, s.start))) ||
        (s.end <= chosen.hit.start && FROM_BEFORE_TURN.test(lower.slice(s.end, chosen.hit.start)))
      ) {
        fromTurn ??= s.streetId;
      } else if (!owner || !moverNamed || owner.mover === moverNamed.mover) {
        // The speaker's "from" is not someone else's, nor the other way round: in "I was coming
        // from Frey when a truck heading north on Chastain turned right", Frey is the speaker's.
        fromStreet ??= s.streetId;
      }
    } else if (role === "to") toStreet ??= s.streetId;
    else if (role === "crossed") crossedStreet ??= s.streetId;
    else if (role === "off") {
      // A street left behind, only when the mover's own words say so: right after the turn
      // ("turned right off Chastain"), or before it ("a car coming off Chastain", "I was
      // pulling out of Chastain"). Not "a lot just off Chastain", and not the speaker leaving
      // one while someone else turned ("a car turned right while I pulled out of Frey").
      const lead = lower.slice(Math.max(0, s.start - 40), s.start);
      if (
        (s.start >= chosen.hit.end && TURNED_OFF.test(lower.slice(chosen.hit.end, s.start))) ||
        afterCorrection(s, CORRECTED_OFF)
      ) {
        leftAfterTurn ??= s.streetId;
      } else if (
        (chosen.mover === "self" && SELF_LEAVING.test(lead)) ||
        (party !== undefined && PARTY_LEAVING.test(lower.slice(party.end, s.start)))
      ) {
        leftBefore ??= s.streetId;
      }
    } else if (role === "on" || role === "along") {
      if (s.start >= chosen.hit.end) {
        // After the maneuver: "turning left on Frey" means onto Frey, and "going straight on
        // Flatbush" means along it. A turn's street is in its own clause: in "turned left,
        // i.e. vehicles heading west on M St", M St is not the street turned onto.
        if (!turning) fromStreet ??= s.streetId;
        else if (allMatches(lower.slice(chosen.hit.end, s.start), CLAUSE_BREAK).length === 0) {
          toStreet ??= s.streetId;
        }
      } else {
        const along =
          party === undefined ? null : PARTY_ALONG.exec(lower.slice(party.end, s.start));
        if (chosen.mover === "self" || along) {
          // Before the maneuver, the street the mover was on: "I was driving on Chastain,
          // turning right", "a car on Frey turned left", "cars heading SE on Frey turn right".
          if (fromStreet === undefined) {
            heading = headingSaid(s, along) ?? heading;
          }
          fromStreet ??= s.streetId;
        }
      }
      // Otherwise it only says where the speaker was: "On Halsted, a bus turned left".
    }
  }
  if (fromTurn) fromStreet = fromTurn;
  fromStreet ??= leftAfterTurn ?? leftBefore;
  // A spoken correction's own street replaces the one the first words gave. A corrected turn
  // cannot leave and enter the same street: the first words' street was the wrong one.
  if (correctedTo && turning) {
    toStreet = correctedTo;
    if (fromStreet === toStreet) fromStreet = undefined;
  }
  // A crossing names its own approach: later words ("looking for traffic on Kansas") do not.
  if (crossing) fromStreet = crossing.fromStreet;
  // A turning vehicle meets a walker on the street it turns onto.
  if (
    !toStreet &&
    crossedStreet &&
    crossedStreet !== fromStreet &&
    chosen.mover === "other" &&
    turning
  ) {
    toStreet = crossedStreet;
  }

  const red = firstMatch(lower, ON_RED);
  if (red) evidence.push(evidenceOf(text, "signal", red));
  const night = firstMatch(lower, NIGHT);
  const day = firstMatch(lower, DAY);
  const time = night ?? day;
  if (time) evidence.push(evidenceOf(text, "time", time));

  evidence.sort((a, b) => a.start - b.start);
  return {
    kind: "movement",
    seat,
    involved,
    mover: chosen.mover,
    movement,
    corrected,
    otherParty,
    fromStreet,
    heading:
      heading !== undefined &&
      heading.street === fromStreet &&
      headingStands(
        lower,
        streetsHeard,
        { hit: chosen.hit, mover: chosen.mover, partyStart: party?.start },
        heading.at,
      )
        ? heading.deg
        : undefined,
    toStreet,
    crossedStreet,
    streetsHeard,
    onRed: red ? true : undefined,
    dayNight: night ? "night" : day ? "day" : undefined,
    evidence,
  };
}

export interface PartialParse {
  /** Parse of every word so far, final or not. Moves the arrow at once. Null mid-sentence. */
  draft: ParseResult | null;
  /** Parse of final words only. Only this may commit the arrow. */
  committed: Movement | null;
}

function joinWords(words: Word[]): { text: string; ranges: [number, number][] } {
  const ranges: [number, number][] = [];
  let text = "";
  for (const w of words) {
    if (text.length > 0) text += " ";
    ranges.push([text.length, text.length + w.text.length]);
    text += w.text;
  }
  return { text, ranges };
}

function withWordIndexes(result: Movement, ranges: [number, number][]): Movement {
  const evidence = result.evidence.map((e) => {
    const idx = ranges
      .map((r, i) => (r[0] < e.end && e.start < r[1] ? i : -1))
      .filter((i) => i >= 0);
    return idx.length > 0 ? { ...e, words: [idx[0], idx[idx.length - 1]] as [number, number] } : e;
  });
  return { ...result, evidence };
}

/** Parses streaming words. Partial words draw a draft; only final words commit. */
export function parsePartial(words: Word[], corner: CornerLexicon): PartialParse {
  const all = joinWords(words);
  const draftRaw = all.text.trim() ? parseFinal(all.text, corner) : null;
  const draft =
    draftRaw === null || (draftRaw.kind === "refusal" && draftRaw.reason === "NO_MOVEMENT")
      ? null
      : draftRaw.kind === "movement"
        ? withWordIndexes(draftRaw, all.ranges)
        : draftRaw;

  const finals: Word[] = [];
  for (const w of words) {
    if (!w.word_is_final) break;
    finals.push(w);
  }
  const fin = joinWords(finals);
  const committedRaw = fin.text.trim() ? parseFinal(fin.text, corner) : null;
  const committed =
    committedRaw?.kind === "movement" ? withWordIndexes(committedRaw, fin.ranges) : null;
  return { draft, committed };
}

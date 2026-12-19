// Pure helpers for "Text it instead": the Photon thread (convex/photonWebhook.ts,
// convex/photonTurn.ts, convex/photonSeats.ts). No Convex functions here, so tests import it.
//
// Privacy: a received Photon message names the sender by handle, which is their phone number
// or email. Nothing in this file stores a handle; sanitizeMessage builds the copy that may be
// stored, from an allowlist, with every handle and every word left out.

import { legSide, legStreet } from "../src/corner/arrow";
import { CORNER_LEXICONS } from "./parse/corners";
import { parseFinal, type Maneuver, type Movement, type ParseResult } from "./parse/grammar";
import { keytermsFor } from "./parse/keyterms";
import {
  lowerSameLength,
  maybeAPlace,
  partOfAPlace,
  VEHICLE_WORDS,
  type CornerLexicon,
} from "./parse/lexicon";
import { placePhrasesAfter } from "./parse/roadUsers";
import { scrubKept } from "./parse/scrub";

/** Any E.164 phone number inside a string. Tests use it to prove none is stored. */
export const E164_ANYWHERE = /\+?[1-9]\d{9,14}/;

/** Longest words a text may hold; longer texts are cut before anything reads them. */
export const MAX_THREAD_TEXT = 600;

/**
 * A handle from the opt-in panel or a message: an E.164 phone number or an email, normalized,
 * or null. US numbers may be written without +1.
 */
export function normalizeHandle(raw: string): string | null {
  const s = raw.trim();
  if (s.length > 254) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return s.toLowerCase();
  const compact = s.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  if (/^[2-9]\d{9}$/.test(compact)) return `+1${compact}`;
  if (/^1[2-9]\d{9}$/.test(compact)) return `+${compact}`;
  return null;
}

/**
 * HMAC-SHA256 of a normalized handle, as lowercase hex: a stable key for one person's seat
 * that is not their number. Web Crypto, so it runs in Convex's default runtime.
 */
export async function handleKey(handle: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(handle));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Json = Record<string, unknown>;
const obj = (x: unknown): Json | undefined =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : undefined;
const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);

/** What a message carries, as far as the thread is concerned. */
export type MessageKind = "text" | "voice" | "attachment" | "other";

export interface Sanitized {
  kind: MessageKind;
  /** The message's words, unscrubbed: hold them in memory only. */
  text: string;
  /** The voice note's attachment id, to download it once. */
  voiceAttachmentId?: string;
  /** When Photon received the message, from its createdAt. */
  sentAt?: number;
  /** The copy safe to store: ids and content types, no handle, no words. */
  stored: Json;
}

/** Content parts of a message: the content itself, or a group's parts. */
function partsOf(content: Json | undefined): Json[] {
  if (!content) return [];
  if (str(content.type) === "group" && Array.isArray(content.parts)) {
    return content.parts.map(obj).filter((p): p is Json => p !== undefined);
  }
  return [content];
}

function isVoice(part: Json): boolean {
  const type = str(part.type);
  return (
    type === "voice" || (type === "attachment" && obj(obj(part.metadata)?.voice) !== undefined)
  );
}

/** A user snapshot with its handle and details left out. */
function userIds(user: unknown): Json | undefined {
  const u = obj(user);
  if (!u) return undefined;
  return { id: str(u.id), platform: str(u.platform), kind: str(u.kind) };
}

/**
 * Reads a received Photon message (data.object of message.received). `stored` is built from an
 * allowlist, so a field Photon adds later is left out rather than kept by accident.
 */
export function sanitizeMessage(message: Json): Sanitized {
  const content = obj(message.content);
  const parts = partsOf(content);
  const whole = parts
    .filter((p) => str(p.type) === "text")
    .map((p) => str(p.text) ?? "")
    .join(" ")
    .trim();
  // A text cut to fit is marked first, so what is left of it can never read as a command.
  const text =
    whole.length > MAX_THREAD_TEXT ? `[cut] ${whole.slice(0, MAX_THREAD_TEXT - 6)}` : whole;
  const voice = parts.find(isVoice);
  const voiceAttachmentId = voice ? str(voice.attachmentId) : undefined;
  const kind: MessageKind = voiceAttachmentId
    ? "voice"
    : text !== ""
      ? "text"
      : parts.some((p) => str(p.type) === "attachment")
        ? "attachment"
        : "other";
  const space = obj(message.space);
  const stored: Json = {
    id: str(message.id),
    platform: str(message.platform),
    status: str(message.status),
    createdAt: str(message.createdAt),
    space: { id: str(space?.id), kind: str(space?.kind), platform: str(space?.platform) },
    sentBy: userIds(message.sentBy),
    receivedBy: userIds(message.receivedBy),
    content: {
      type: str(content?.type),
      parts: parts.map((p) => ({ type: str(p.type), attachmentId: str(p.attachmentId) })),
    },
  };
  const sentAt = Date.parse(str(message.createdAt) ?? "");
  return {
    kind,
    text,
    ...(voiceAttachmentId ? { voiceAttachmentId } : {}),
    ...(Number.isFinite(sentAt) ? { sentAt } : {}),
    stored,
  };
}

/** Content types that answer nothing: read receipts, typing, reactions and the like. */
export function startsTurn(kind: MessageKind): boolean {
  return kind !== "other";
}

/** Every corner street and landmark, so words can be scrubbed before the corner is known. */
const ALL_CORNERS: CornerLexicon = {
  slug: "all",
  streets: Object.values(CORNER_LEXICONS).flatMap((c) => c.streets),
  landmarks: Object.values(CORNER_LEXICONS).flatMap((c) => c.landmarks),
};

/** Street names and landmarks of every corner, to prime AssemblyAI before the corner is known. */
export function voiceKeyterms(): string[] {
  return keytermsFor(ALL_CORNERS);
}

/** An email address, or a web address, anywhere in a text. */
const CONTACT = /\S+@\S+\.\S+|\bhttps?:\/\/\S+|\bwww\.\S+/gi;
/**
 * The TAKE BACK command, when a text is that alone (any case, punctuation, spacing), with the
 * story's number if it gives one: "TAKE BACK 4821", "undo #4821", "take back". Null otherwise.
 */
function takeBackOf(text: string): { code?: string } | null {
  const t = text
    .toLowerCase()
    .replace(/[.!?#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m = /^(?:take ?back|undo)(?: (\d{4}))?$/.exec(t);
  if (m === null) return null;
  return m[1] === undefined ? {} : { code: m[1] };
}

/**
 * The number a saved story's line gives for TAKE BACK: four digits worked out from the
 * account's id, so nothing more is stored. Two stories of one thread can share one, rarely;
 * then TAKE BACK takes neither (photonData.takeBack).
 */
export function takeBackCode(accountId: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < accountId.length; i++) {
    h ^= accountId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return String(1000 + (h % 9000));
}
/** A run of 7 or more digits, with the separators people write numbers with: any phone number. */
const LONG_NUMBER = /\+?\d[\d\s().-]{5,}\d/g;

/**
 * The words with names, plates, phone numbers, times, blame and car models removed (the site's
 * scrub), then any email, web address or long number the scrub's patterns do not catch. Names
 * are found by pattern, so this removes the ones it can spot, not every one.
 */
export function scrubThread(text: string): string {
  // The TAKE BACK command alone: in capitals it looks like a name to the scrub, and it holds
  // nothing personal, so it is kept as the command, with its number.
  const command = takeBackOf(text);
  if (command !== null) return command.code ? `take back ${command.code}` : "take back";
  const kept = scrubKept(text.slice(0, MAX_THREAD_TEXT), { corner: ALL_CORNERS });
  const cut = kept.replace(CONTACT, " ").replace(LONG_NUMBER, " ").replace(/\s+/g, " ").trim();
  // Only the command itself is the command: a text that reads as it once something was cut
  // out ("take www.example.com back", "take back 12345678.") is marked, so it is not.
  return takeBackOf(cut) !== null ? `${cut} [removed]` : cut;
}

/** What a scrubbed text asks for, before it is read as an account. */
export type Intent =
  | { kind: "stop" }
  | { kind: "yes" }
  /** With no number, it only says how; a number names exactly one saved story. */
  | { kind: "takeBack"; code?: string }
  | { kind: "pick"; index: number }
  | { kind: "words"; text: string };

export function intentOf(scrubbed: string): Intent {
  const t = scrubbed
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, "");
  if (/^(stop|stopall|unsubscribe|cancel|end|quit)$/.test(t)) return { kind: "stop" };
  const command = takeBackOf(scrubbed);
  if (command !== null) return { kind: "takeBack", ...command };
  // Only the word the thread asks for. "y" or "yeah" is read as words, not as consent.
  if (t === "yes") return { kind: "yes" };
  const pick = /^([1-9])\)?$/.exec(t);
  if (pick) return { kind: "pick", index: Number(pick[1]) };
  return { kind: "words", text: scrubbed.trim() };
}

/** Whether a scrubbed text asks to restart a thread the person stopped. */
export function isStart(scrubbed: string): boolean {
  return /^(start|unstop)$/.test(
    scrubbed
      .trim()
      .toLowerCase()
      .replace(/[.!]+$/, ""),
  );
}

/** The corners a thread can choose from, in the order the "Which corner?" reply lists them. */
export const THREAD_CORNERS = [
  { slug: "ga-chastain-frey", label: "Chastain and Frey" },
  { slug: "ga-frey-skipspann", label: "Frey and Skip Spann" },
  { slug: "nyc-atlantic-flatbush", label: "Atlantic and Flatbush" },
  { slug: "chi-halsted-roosevelt", label: "Halsted and Roosevelt" },
] as const;

export type CornerChoice = { kind: "one"; slug: string } | { kind: "ask" };

/**
 * The corner the words are about: the one with the most of its own streets heard, when that
 * corner is the only one with that many. A tie or no street at all asks, never guesses.
 */
export function cornerFromWords(text: string): CornerChoice {
  let best = 0;
  let winners: string[] = [];
  for (const { slug } of THREAD_CORNERS) {
    const lexicon = CORNER_LEXICONS[slug];
    if (!lexicon) continue;
    const result = parseFinal(text, lexicon);
    const heard = new Set(
      result.kind === "refusal" ? [] : result.streetsHeard.map((hit) => hit.streetId),
    ).size;
    if (heard > best) {
      best = heard;
      winners = [slug];
    } else if (heard === best && heard > 0) {
      winners.push(slug);
    }
  }
  return winners.length === 1 ? { kind: "one", slug: winners[0]! } : { kind: "ask" };
}

/** The reading of the words at one corner. */
export function readAt(text: string, slug: string): ParseResult | null {
  const lexicon = CORNER_LEXICONS[slug];
  return lexicon ? parseFinal(text, lexicon) : null;
}

/** First line in a new thread. Every clause is checked against the code (photonTurn.ts). */
export const CONSENT_LINE =
  "This is Sorry Wave. We keep your words up to a day to read them, removing names and numbers we can spot. Voice notes go to AssemblyAI to become text. Reply YES to put what happened on the corner; your words are not shown. Reply STOP to end.";

export const WHICH_CORNER = `Which corner? ${THREAD_CORNERS.map((c, i) => `${i + 1} ${c.label}`).join(", ")}`;

const TURN_WORDS: Record<string, string> = {
  STRAIGHT: "going straight",
  LEFT: "turning left",
  RIGHT: "turning right",
  U_TURN: "making a U-turn",
};

/**
 * A leg in the words of the pick list: "From the east on Chastain Rd". A text reply and the
 * apps' confirm step (accounts.reading) both say an approach this way.
 */
export function approachLabel(slug: string, legId: string): string {
  const lexicon = CORNER_LEXICONS[slug];
  return `From the ${legSide(legId)} on ${lexicon ? legStreet(lexicon, legId) : legId}`;
}

/** Before the party's word: a parked vehicle did not move ("a parked truck", "a parked white van"). */
const PARKED_BEFORE = /\bparked\s+(?:[a-z]+\s+)?$/;
/**
 * Before "cab": a pickup's or a truck's cab ("A crew cab turned right", "The sleeper cab", "Two crew
 * cabs"), which is no taxi. The pickup's word must open the words, after at most "a", "the", "two"
 * or a word like them, or open a sentence or a clause after a comma with such a word ("I waited.
 * The crew cab turned right", "Then, a crew cab"). Anywhere else the words before it can end
 * another phrase ("leaving the quad cabs", "with my arm extended cabs", "me and my crew cabs", "a
 * flight crew cab"), or the cab can be one the real taxi passed ("A taxi passed a crew cab"), so
 * they read "A taxi", as on main. Between the pickup's word and the cab, spaces or one hyphen
 * only, so a line break or a dash between phrases never joins them. "King Cab" and "Super Cab"
 * are pickup names too ("A King Cab"), so they read "A vehicle", where main said "A taxi". A match
 * can only turn "A taxi" into "A vehicle", so it never names the wrong kind.
 */
const PICKUP_DET =
  "a|an|the|that|this|his|her|my|our|their|your|its|one|two|three|another|some|those|these";
const PICKUP_CAB_BEFORE = new RegExp(
  String.raw`(?:^\s*(?:(?:${PICKUP_DET})\s+)?|[.!?,]\s+(?:${PICKUP_DET})\s+)(?:crew|extended|ext|king|double|quad|super|mega|sleeper)(?:[ \t]+|-)$`,
);

/**
 * The lexicon's fixed words for the vehicle that moved ("A bus"), or "A vehicle" when the words
 * cannot tell: the party's word names no kind of vehicle, is followed by a stop, line or stand
 * ("near another bus stop", "near the taxi stands", "a truck stops"), is parked, is a pickup's or
 * a truck's cab ("a crew cab"), or the words hold any other vehicle word outside a place ("a car
 * near a parked truck", "in front of my car", "a driver next to a truck"). The parser never reads a
 * place ("near the bus stop") as the party, and a place's vehicle word is no second vehicle.
 * Never the word as typed. This reads the parser's party, so a story the parser misreads can
 * still get the wrong vehicle.
 */
function vehicleSaid(result: Movement, words: string): string {
  const said = VEHICLE_WORDS.get(result.otherParty?.label ?? "");
  if (!said) return "A vehicle";
  const lower = lowerSameLength(words);
  const party = result.evidence.find((e) => e.role === "party");
  if (!party || maybeAPlace(lower, party.end)) return "A vehicle";
  if (PARKED_BEFORE.test(lower.slice(0, party.start))) return "A vehicle";
  const cab = /^cabs?$/.test(lower.slice(party.start, party.end));
  if (cab && PICKUP_CAB_BEFORE.test(lower.slice(0, party.start))) return "A vehicle";
  // The same words the parser reads as a vehicle (convex/parse/grammar.ts builds it this way).
  const pattern = new RegExp(`\\b(?:${[...VEHICLE_WORDS.keys()].join("|")})\\b`, "g");
  const beside = placePhrasesAfter(lower, party.end);
  for (const m of lower.matchAll(pattern)) {
    if (m.index >= beside.start && m.index < beside.end) continue;
    if (partOfAPlace(lower, m.index, m.index + m[0].length)) continue;
    if (VEHICLE_WORDS.get(m[0]) !== said) return "A vehicle";
  }
  return said;
}

/**
 * The facts read from `words`, never the words themselves: the outbox keeps every reply.
 * `approach`, the placed leg in the words of the pick list ("From the east on Chastain Rd"),
 * says which side: a street can reach the corner from two sides.
 */
export function heardLine(
  result: Exclude<ParseResult, { kind: "refusal" }>,
  words: string,
  slug: string,
  approach?: string,
): string {
  const lexicon = CORNER_LEXICONS[slug];
  const street = (id: string | undefined) => lexicon?.streets.find((s) => s.id === id)?.name;
  const who =
    result.mover === "self"
      ? "You were"
      : result.otherParty?.kind === "cyclist"
        ? "A cyclist was"
        : result.otherParty?.kind === "walker"
          ? "Someone walking was"
          : `${vehicleSaid(result, words)} was`;
  const from = approach
    ? approach.replace(/^From/, "from")
    : street(result.fromStreet) && `from ${street(result.fromStreet)}`;
  return `${who} ${TURN_WORDS[result.movement] ?? "moving"}${from ? ` ${from}` : ""}.`;
}

// The thread's replies. Every line is plain text, short, and states facts read from the
// words, never the words themselves (the component's outbox keeps each reply).
export const LINES = {
  stopped: "Stopped. Your held words are deleted and this line will be released.",
  stoppedSaved:
    "Stopped. Your held words are deleted and this line will be released. Stopping does not take back your saved story.",
  takeBackHow:
    "To take a story back, reply TAKE BACK and the number from its Saved message, like TAKE BACK 1234.",
  couldNotTakeBack: "That did not take it back. Try again in a few minutes.",
  nothingWaiting: "Nothing is waiting for a YES. Text what happened at the corner.",
  readAgain: "Nothing saved yet. Your words read this way now:",
  typeIt: "Type what happened at the corner.",
  askTurn: "Which way did they go: straight, left, right or a U-turn?",
  askStreet: "Which street were they on before they turned?",
  noExit: "That turn has no way out at this corner. Text it again?",
  couldNotSave: "That did not save. Reply YES again in a few minutes.",
  pastItsDay:
    "That story waited too long, so its words were deleted before it could save. Text what happened again.",
  stillSaving: "Still saving it. If no Saved message comes in a few minutes, reply YES again.",
  voiceEarly:
    "I couldn't confirm our message about voice notes went out before that note, so I did not play it. Send it again, or type what happened.",
  voiceBusy: "I can't listen to voice notes right now. Type what happened.",
  voiceFailed: "I could not hear that voice note. Type what happened, or send it again.",
  voiceLate: "That voice note came before your newer messages, so its YES did not count.",
  oneAtATime: "Send YES or TAKE BACK on its own.",
  restart: "You stopped this thread. Reply START to begin again.",
} as const;

/** How TAKE BACK went for one number. */
export type TakeBackResult = "removed" | "already" | "shared" | "none";

/**
 * The one reply for a TAKE BACK turn, naming each number with how it went, so a spent reply
 * budget cannot leave a person with half the answer.
 */
export function takeBackLine(results: { code: string; result: TakeBackResult }[]): string {
  const said = (code: string, result: TakeBackResult) =>
    ({
      removed: `Taken back ${code}. It no longer counts.`,
      already: `${code} is already off the corner.`,
      shared: `Two of your stories have the number ${code}, so I did not take either back.`,
      none: `None of your saved stories here has the number ${code}.`,
    })[result];
  return results.map(({ code, result }) => said(code, result)).join(" ");
}

/** The reply after a YES saves the account. It shows once the corner clerk checks it. */
export function savedLine(slug: string, link: string, held: boolean, code: string): string {
  const label = THREAD_CORNERS.find((c) => c.slug === slug)?.label ?? "the corner";
  const takeBack = `Reply TAKE BACK ${code} to remove it.`;
  return held
    ? `Saved, but ${label} is busy right now, so it will not show. ${takeBack} ${link}`
    : `Saved for ${label}. ${takeBack} It shows there once it is checked: ${link}`;
}

/** "Reply YES to put it on Chastain and Frey." */
export function yesPrompt(slug: string): string {
  const label = THREAD_CORNERS.find((c) => c.slug === slug)?.label ?? "the corner";
  return `Reply YES to put it on ${label}.`;
}

/** What a thread holds between turns (photonThreads.draft). */
export interface Draft {
  words: string;
  /** corner: more words or a corner number are needed; leg: an approach; yes: a YES. */
  step: "corner" | "leg" | "yes";
  cornerSlug?: string;
  fromLeg?: string;
  legOptions?: string[];
  /**
   * The turn the reply stated. A YES saves only while the words still read this turn from
   * `fromLeg`; a draft from before readings were kept has none and is read again.
   */
  movement?: Maneuver;
  /**
   * The outbox key of the reply that asked for YES on this reading. A YES counts only once
   * that reply was sent before the YES arrived (photonData.takeDraft).
   */
  statedKey?: string;
  /** When the oldest of these words arrived. Clarifying keeps it, so words never outlive a day. */
  heldSince: number;
}

export type Placement =
  | { status: "placed"; fromLeg: string }
  | { status: "options"; options: string[] }
  | { status: "no_exit" }
  | { status: "no_corner" };

/** Where a voice note's hearing stands (photonMessages.voiceState). */
export type VoiceState = "waiting" | "working" | "heard" | "early" | "busy" | "failed" | "stopped";

export interface TurnMessage {
  kind: "text" | "voice" | "attachment";
  words: string;
  voice?: VoiceState;
  /** A voice note heard after a newer message came in. */
  late?: boolean;
}

/** The reply for a voice note that was not heard; none for one that was. */
function unheardLine(m: TurnMessage): string | null {
  if (m.kind !== "voice" || m.voice === "heard") return null;
  if (m.voice === "early") return LINES.voiceEarly;
  if (m.voice === "busy") return LINES.voiceBusy;
  return LINES.voiceFailed;
}

export interface Decision {
  replies: string[];
  /** The next draft; null clears it; undefined leaves it as it was. */
  draft?: Draft | null;
  act?: "publish" | "stop" | "takeBack";
}

/**
 * The thread's next step for one turn. `place` puts a reading on a corner's legs; `legLabel`
 * names an approach the way the web does ("From the west on Roosevelt Rd").
 */
export async function decide(input: {
  draft: Draft | null;
  messages: TurnMessage[];
  now: number;
  place: (slug: string, parsed: ParseResult) => Promise<Placement>;
  legLabel: (slug: string, legId: string) => string;
  /**
   * The YES came before its reading was sent (photonData.takeDraft): the reading is said
   * again, the picked side and turn kept, and nothing is saved.
   */
  restate?: boolean;
  /**
   * An earlier YES's save is still running, or this turn waited on one: a YES with no draft
   * left is handed to photonData.takeDraft, which says how that save went.
   */
  saving?: boolean;
}): Promise<Decision> {
  const { draft, messages, now, place, legLabel } = input;
  if (messages.length === 0) return { replies: [] };
  // A YES heard late was said before newer messages, so it confirms nothing. A TAKE BACK
  // names its story by number, so when it is heard does not matter.
  const lateYes = (m: TurnMessage) => m.late === true && intentOf(m.words).kind === "yes";
  // Typed words count whatever the message kind: a voice note sent with typed STOP is a STOP.
  const texts = messages.filter((m) => m.words.trim() !== "" && !lateYes(m));
  const intents = texts.map((m) => intentOf(m.words));
  // STOP anywhere in the turn wins over everything else in it.
  if (intents.some((i) => i.kind === "stop")) {
    return { replies: [LINES.stopped], draft: null, act: "stop" };
  }
  // A voice note that was heard carries its words; one that was not says why, once per reason.
  const extra = [
    ...new Set(messages.map(unheardLine).filter((l): l is string => l !== null)),
    ...(messages.some(lateYes) ? [LINES.voiceLate] : []),
  ];
  if (texts.length === 0) {
    if (extra.length === 0) return { replies: [LINES.typeIt] };
    // A reading still waiting for YES is asked again: a newer message may have cancelled its prompt.
    const ask = draft?.step === "yes" && draft.cornerSlug ? [yesPrompt(draft.cornerSlug)] : [];
    return { replies: [...extra, ...ask] };
  }
  // TAKE BACK, like YES, counts only when it is all the turn says. The turn takes back the
  // thread's newest saved story and says how it went.
  if (intents.every((i) => i.kind === "takeBack")) return { replies: extra, act: "takeBack" };
  // YES counts only when it is all the turn says: words beside it are a correction, and a
  // correction is read and confirmed again.
  if (intents.every((i) => i.kind === "yes")) {
    if (draft?.step !== "yes") {
      if (input.saving === true && draft === null) return { replies: extra, act: "publish" };
      return { replies: [...extra, LINES.nothingWaiting] };
    }
    // A YES confirms the approach and turn its reply stated. Words that read otherwise now
    // (the grammar changed since), or a draft from before readings were kept, save nothing:
    // they are read again and the new reading waits for its own YES.
    if (await stillReads(draft)) {
      if (input.restate !== true) return { replies: extra, act: "publish" };
      const kept: Draft = { ...draft };
      delete kept.statedKey;
      return { replies: [...extra, LINES.readAgain, stating(kept)], draft: kept };
    }
    const again = await read(draft.words, draft.cornerSlug, draft.heldSince);
    return { ...again, replies: [...extra, LINES.readAgain, ...again.replies] };
  }
  const only = intents.length === 1 ? intents[0] : undefined;
  if (only?.kind === "pick" && draft?.step === "corner" && !draft.cornerSlug) {
    const corner = THREAD_CORNERS[only.index - 1];
    if (corner) return withExtra(await read(draft.words, corner.slug, draft.heldSince));
  }
  if (only?.kind === "pick" && draft?.step === "leg" && draft.cornerSlug) {
    const fromLeg = draft.legOptions?.[only.index - 1];
    if (fromLeg) {
      // The reply asking for YES states the whole reading, the picked side with it: it is
      // the reply a YES confirms (photonData.takeDraft).
      const result = readAt(draft.words, draft.cornerSlug);
      if (result !== null && result.kind !== "refusal" && result.movement === draft.movement) {
        const heard = heardLine(
          result,
          draft.words,
          draft.cornerSlug,
          legLabel(draft.cornerSlug, fromLeg),
        );
        return withExtra({
          replies: [`${heard} ${yesPrompt(draft.cornerSlug)}`],
          draft: { ...draft, step: "yes", fromLeg, legOptions: undefined },
        });
      }
      // The words read otherwise now: they are read again.
      return withExtra(await read(draft.words, draft.cornerSlug, draft.heldSince));
    }
  }

  // New words, with any YES or TAKE BACK left out. While the thread is still asking, they add
  // to what it holds and keep its first time; after a reading waits for YES, they replace it.
  const fresh = texts
    .filter((_, i) => intents[i]!.kind !== "yes" && intents[i]!.kind !== "takeBack")
    .map((m) => m.words);
  // YES beside TAKE BACK, and nothing else: neither is done, and the reading stays as it was.
  if (fresh.length === 0) return withExtra({ replies: [LINES.oneAtATime] });
  const adding = draft !== null && draft.step !== "yes";
  const words = [adding ? draft.words : "", ...fresh].join(" ").trim().slice(0, MAX_THREAD_TEXT);
  return withExtra(
    await read(words, adding ? draft.cornerSlug : undefined, adding ? draft.heldSince : now),
  );

  /** Whether the words still give the approach and turn the waiting reply stated. */
  async function stillReads(held: Draft): Promise<boolean> {
    const { cornerSlug, fromLeg, movement } = held;
    if (!cornerSlug || fromLeg === undefined || movement === undefined) return false;
    const result = readAt(held.words, cornerSlug);
    if (result === null || result.kind === "refusal" || result.movement !== movement) return false;
    const placed = await place(cornerSlug, result);
    if (placed.status === "placed") return placed.fromLeg === fromLeg;
    return placed.status === "options" && placed.options.includes(fromLeg);
  }

  /** The reply a waiting reading is confirmed by: its turn and side, then the YES prompt. */
  function stating(held: Draft): string {
    const slug = held.cornerSlug!;
    const result = readAt(held.words, slug);
    const side = held.fromLeg !== undefined ? legLabel(slug, held.fromLeg) : undefined;
    const heard =
      result !== null && result.kind !== "refusal" ? heardLine(result, held.words, slug, side) : "";
    return `${heard} ${yesPrompt(slug)}`.trim();
  }

  function withExtra(d: Decision): Decision {
    return { ...d, replies: [...extra, ...d.replies] };
  }

  async function read(
    words: string,
    knownSlug: string | undefined,
    heldSince: number,
  ): Promise<Decision> {
    const choice: CornerChoice = knownSlug
      ? { kind: "one", slug: knownSlug }
      : cornerFromWords(words);
    if (choice.kind === "ask") {
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", heldSince } };
    }
    const slug = choice.slug;
    const result = readAt(words, slug);
    if (result === null)
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", heldSince } };
    if (result.kind === "refusal") {
      return {
        replies: [result.reason === "NO_MOVEMENT" ? LINES.askTurn : LINES.askStreet],
        draft: { words, step: "corner", cornerSlug: slug, heldSince },
      };
    }
    const placed = await place(slug, result);
    if (placed.status === "no_exit") return { replies: [LINES.noExit], draft: null };
    if (placed.status === "no_corner")
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", heldSince } };
    if (placed.status === "options") {
      const heard = heardLine(result, words, slug);
      const list = placed.options.map((leg, i) => `${i + 1} ${legLabel(slug, leg)}`).join(", ");
      return {
        replies: [`${heard} Which way were they coming? ${list}`],
        draft: {
          words,
          step: "leg",
          cornerSlug: slug,
          legOptions: placed.options,
          movement: result.movement,
          heldSince,
        },
      };
    }
    const heard = heardLine(result, words, slug, legLabel(slug, placed.fromLeg));
    return {
      replies: [`${heard} ${yesPrompt(slug)}`],
      draft: {
        words,
        step: "yes",
        cornerSlug: slug,
        fromLeg: placed.fromLeg,
        movement: result.movement,
        heldSince,
      },
    };
  }
}

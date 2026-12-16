// Pure helpers for "Text it instead": the Photon thread (convex/photonWebhook.ts,
// convex/photonTurn.ts, convex/photonSeats.ts). No Convex functions here, so tests import it.
//
// Privacy: a received Photon message names the sender by handle, which is their phone number
// or email. Nothing in this file stores a handle; sanitizeMessage builds the copy that may be
// stored, from an allowlist, with every handle and every word left out.

import { CORNER_LEXICONS } from "./parse/corners";
import { parseFinal, type ParseResult } from "./parse/grammar";
import type { CornerLexicon } from "./parse/lexicon";
import { scrub } from "./parse/scrub";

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
  const text = parts
    .filter((p) => str(p.type) === "text")
    .map((p) => str(p.text) ?? "")
    .join(" ")
    .trim()
    .slice(0, MAX_THREAD_TEXT);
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
  return { kind, text, ...(voiceAttachmentId ? { voiceAttachmentId } : {}), stored };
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

/** The words with names, plates, phone numbers, times, blame and car models removed. */
export function scrubThread(text: string): string {
  return scrub(text.slice(0, MAX_THREAD_TEXT), { corner: ALL_CORNERS }).kept;
}

/** What a scrubbed text asks for, before it is read as an account. */
export type Intent =
  | { kind: "stop" }
  | { kind: "yes" }
  | { kind: "pick"; index: number }
  | { kind: "words"; text: string };

export function intentOf(scrubbed: string): Intent {
  const t = scrubbed
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, "");
  if (/^(stop|stopall|unsubscribe|cancel|end|quit)$/.test(t)) return { kind: "stop" };
  if (/^(yes|y|yeah|yep)$/.test(t)) return { kind: "yes" };
  const pick = /^([1-9])\)?$/.exec(t);
  if (pick) return { kind: "pick", index: Number(pick[1]) };
  return { kind: "words", text: scrubbed.trim() };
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
  "This is Sorry Wave. We hold your words up to a day, with names removed, until you reply YES to put them on the corner. Reply STOP to end.";

export const WHICH_CORNER = `Which corner? ${THREAD_CORNERS.map((c, i) => `${i + 1} ${c.label}`).join(", ")}`;

const TURN_WORDS: Record<string, string> = {
  STRAIGHT: "going straight",
  LEFT: "turning left",
  RIGHT: "turning right",
  U_TURN: "making a U-turn",
};

/** The facts read from the words, never the words themselves: the outbox keeps every reply. */
export function heardLine(result: Exclude<ParseResult, { kind: "refusal" }>, slug: string): string {
  const lexicon = CORNER_LEXICONS[slug];
  const street = (id: string | undefined) => lexicon?.streets.find((s) => s.id === id)?.name;
  const who =
    result.mover === "self"
      ? "You were"
      : result.otherParty?.kind === "cyclist"
        ? "A cyclist was"
        : result.otherParty?.kind === "walker"
          ? "Someone walking was"
          : "A car was";
  const from = street(result.fromStreet);
  return `${who} ${TURN_WORDS[result.movement] ?? "moving"}${from ? ` from ${from}` : ""}.`;
}

// The thread's replies. Every line is plain text, short, and states facts read from the
// words, never the words themselves (the component's outbox keeps each reply).
export const LINES = {
  stopped: "Stopped. Your held words are deleted and this line is released.",
  nothingWaiting: "Nothing is waiting for a YES. Text what happened at the corner.",
  voiceSoon: "Voice notes are coming soon. For now, type what happened.",
  typeIt: "Type what happened at the corner.",
  askTurn: "Which way did they go: straight, left, right or a U-turn?",
  askStreet: "Which street were they on before they turned?",
  noExit: "That turn has no way out at this corner. Text it again?",
  couldNotSave: "That did not save. Reply YES again in a few minutes.",
} as const;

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
  updatedAt: number;
}

export type Placement =
  | { status: "placed"; fromLeg: string }
  | { status: "options"; options: string[] }
  | { status: "no_exit" }
  | { status: "no_corner" };

export interface TurnMessage {
  kind: "text" | "voice" | "attachment";
  words: string;
}

export interface Decision {
  replies: string[];
  /** The next draft; null clears it; undefined leaves it as it was. */
  draft?: Draft | null;
  act?: "publish" | "stop";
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
}): Promise<Decision> {
  const { draft, messages, now, place, legLabel } = input;
  const last = messages.at(-1);
  if (last === undefined) return { replies: [] };
  if (last.kind === "voice") return { replies: [LINES.voiceSoon] };
  const texts = messages.filter((m) => m.kind === "text" && m.words.trim() !== "");
  if (texts.length === 0) return { replies: [LINES.typeIt] };

  const intent = intentOf(texts.at(-1)!.words);
  if (intent.kind === "stop") return { replies: [LINES.stopped], draft: null, act: "stop" };
  if (intent.kind === "yes") {
    return draft?.step === "yes"
      ? { replies: [], act: "publish" }
      : { replies: [LINES.nothingWaiting] };
  }
  if (intent.kind === "pick" && draft?.step === "corner" && !draft.cornerSlug) {
    const corner = THREAD_CORNERS[intent.index - 1];
    if (corner) return read(draft.words, corner.slug);
  }
  if (intent.kind === "pick" && draft?.step === "leg" && draft.cornerSlug) {
    const fromLeg = draft.legOptions?.[intent.index - 1];
    if (fromLeg) {
      return {
        replies: [yesPrompt(draft.cornerSlug)],
        draft: { ...draft, step: "yes", fromLeg, legOptions: undefined, updatedAt: now },
      };
    }
  }

  // New words. While the thread is still asking, they add to what it holds.
  const adding = draft !== null && draft.step !== "yes";
  const words = [adding ? draft.words : "", ...texts.map((m) => m.words)]
    .join(" ")
    .trim()
    .slice(0, MAX_THREAD_TEXT);
  return read(words, adding ? draft.cornerSlug : undefined);

  async function read(words: string, knownSlug: string | undefined): Promise<Decision> {
    const choice: CornerChoice = knownSlug
      ? { kind: "one", slug: knownSlug }
      : cornerFromWords(words);
    if (choice.kind === "ask") {
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", updatedAt: now } };
    }
    const slug = choice.slug;
    const result = readAt(words, slug);
    if (result === null)
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", updatedAt: now } };
    if (result.kind === "refusal") {
      return {
        replies: [result.reason === "NO_MOVEMENT" ? LINES.askTurn : LINES.askStreet],
        draft: { words, step: "corner", cornerSlug: slug, updatedAt: now },
      };
    }
    const placed = await place(slug, result);
    if (placed.status === "no_exit") return { replies: [LINES.noExit], draft: null };
    if (placed.status === "no_corner")
      return { replies: [WHICH_CORNER], draft: { words, step: "corner", updatedAt: now } };
    const heard = heardLine(result, slug);
    if (placed.status === "options") {
      const list = placed.options.map((leg, i) => `${i + 1} ${legLabel(slug, leg)}`).join(", ");
      return {
        replies: [`${heard} Which way were they coming? ${list}`],
        draft: { words, step: "leg", cornerSlug: slug, legOptions: placed.options, updatedAt: now },
      };
    }
    return {
      replies: [`${heard} ${yesPrompt(slug)}`],
      draft: { words, step: "yes", cornerSlug: slug, updatedAt: now },
    };
  }
}

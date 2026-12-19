// A second reading of one comment by a language model, through AssemblyAI's LLM Gateway.
// The model may propose, never invent: a proposal counts only when both words it quotes
// were said, the street quote names the street it proposes, and the movement quote is a
// phrase this grammar itself reads as that movement. Pure, no network: the action in
// convex/speech.ts sends the request and the eval in scripts/evals replays recordings.
import {
  approachStreetsFor,
  approachStreetsIn,
  maneuversIn,
  type Maneuver,
  type ParseResult,
} from "./grammar";
import { findStreets, lowerSameLength, type CornerLexicon } from "./lexicon";

export const GATEWAY_URL = "https://llm-gateway.assemblyai.com/v1/chat/completions";
/**
 * Gemini, a model family that labelled none of set B (Codex and Claude did), so its
 * agreement with the labels is not a model agreeing with itself.
 */
export const GATEWAY_MODEL = "gemini-2.5-flash-lite";
/** How long the site waits for the model before keeping the grammar's arrow. */
export const GATEWAY_TIMEOUT_MS = 2000;
/** The most characters of a comment sent to the model. */
export const GATEWAY_MAX_TEXT = 600;
export const GATEWAY_MAX_OUTPUT_TOKENS = 200;
/**
 * List prices in US dollars per million tokens for GATEWAY_MODEL, from the Gateway's own
 * GET /v1/models (read 2026-12-16): $0.10 in and $0.40 out on the global tier, plus 10% on
 * the default US tier these requests use. An estimate until a bill line confirms it.
 */
export const GATEWAY_USD_PER_MILLION = { input: 0.11, output: 0.44 } as const;

/** Estimated cost of one call in micro-dollars, from its token counts. */
export function callMicroUsd(inputTokens: number, outputTokens: number): number {
  const { input, output } = GATEWAY_USD_PER_MILLION;
  return inputTokens * input + outputTokens * output;
}

/**
 * The most one request can bill, in micro-dollars, counting one input token per UTF-8 byte
 * of the serialized request (a byte-fallback tokenizer makes no more) and the output cap.
 * Measured on the request itself, so emoji or escaped control characters in a turn are paid
 * for at their real size, not at their length in characters.
 */
export function requestWorstCaseMicroUsd(body: unknown): number {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
  return Math.ceil(callMicroUsd(bytes, GATEWAY_MAX_OUTPUT_TOKENS));
}

const MOVEMENTS = ["STRAIGHT", "LEFT", "RIGHT", "U_TURN"] as const satisfies readonly Maneuver[];

export interface Proposal {
  kind: "movement" | "none";
  fromStreet: string;
  fromQuote: string;
  movement: Maneuver | "NONE";
  movementQuote: string;
}

export type Check =
  | { ok: true; fromStreet: string; movement: Maneuver }
  | {
      ok: false;
      reason:
        | "NONE"
        | "BAD_SHAPE"
        | "UNKNOWN_STREET"
        | "QUOTE_NOT_SAID"
        | "STREET_NOT_IN_QUOTE"
        | "NO_APPROACH_WORD"
        | "MOVEMENT_NOT_IN_QUOTE"
        | "NOT_THE_MOVERS_STREET";
    };

const SYSTEM = [
  "You read one short comment that someone wrote or said about a street corner.",
  "The streets at this corner are listed with an id and a name.",
  "Decide whether the comment describes one road user (a driver, cyclist or walker) moving",
  "through the corner: the street they came along, and whether they went straight, turned",
  "left, turned right or made a U-turn.",
  "Rules:",
  "- Use only the words in the comment. Never guess.",
  "- fromQuote: copy, exactly as written, the shortest part of the comment that names the",
  "  street they came along, with the word before it that says so (for example",
  '  "coming down on Frey" or "from Chastain"). fromStreet: the id of that street.',
  '  Naming the corner itself ("at Frey and Chastain") does not say which street.',
  "- movementQuote: copy, exactly as written, the shortest part of the comment that says",
  '  the movement, with its verb (for example "made a left", not "a left").',
  "- Going through the corner without turning, including running a red light, is STRAIGHT.",
  "- If the comment does not say both the street they came along and the movement, answer",
  '  kind "none", movement "NONE" and empty strings.',
].join("\n");

const SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["movement", "none"] },
    fromStreet: { type: "string" },
    fromQuote: { type: "string" },
    movement: { type: "string", enum: [...MOVEMENTS, "NONE"] },
    movementQuote: { type: "string" },
  },
  required: ["kind", "fromStreet", "fromQuote", "movement", "movementQuote"],
  additionalProperties: false,
} as const;

/** The chat completions body for one comment. Only the eval names another model. */
export function gatewayRequest(text: string, corner: CornerLexicon, model: string = GATEWAY_MODEL) {
  const user = {
    streets: corner.streets.map(({ id, name }) => ({ id, name })),
    comment: text.slice(0, GATEWAY_MAX_TEXT),
  };
  return {
    model,
    temperature: 0,
    max_tokens: GATEWAY_MAX_OUTPUT_TOKENS,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: JSON.stringify(user) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "movement", strict: true, schema: SCHEMA },
    },
  };
}

/** The model's message content as a proposal, or null when it is not JSON. */
export function readProposal(content: unknown): unknown {
  if (typeof content !== "string") return null;
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

const KEYS = ["fromQuote", "fromStreet", "kind", "movement", "movementQuote"];

function isProposal(raw: unknown): raw is Proposal {
  if (typeof raw !== "object" || raw === null) return false;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).sort().join() !== KEYS.join()) return false;
  if (KEYS.some((k) => typeof r[k] !== "string")) return false;
  if (r.kind === "none") return true;
  return (
    r.kind === "movement" &&
    (MOVEMENTS as readonly unknown[]).includes(r.movement) &&
    (r.fromQuote as string).trim() !== "" &&
    (r.movementQuote as string).trim() !== ""
  );
}

/** Lowercase and single-spaced, the way the grammar compares words. */
function plain(text: string): string {
  return lowerSameLength(text).replace(/\s+/g, " ").trim();
}

export function validateProposal(raw: unknown, text: string, corner: CornerLexicon): Check {
  if (!isProposal(raw)) return { ok: false, reason: "BAD_SHAPE" };
  if (raw.kind === "none") return { ok: false, reason: "NONE" };
  const movement = raw.movement as Maneuver;
  if (!corner.streets.some((s) => s.id === raw.fromStreet)) {
    return { ok: false, reason: "UNKNOWN_STREET" };
  }
  const said = plain(text);
  if (!said.includes(plain(raw.fromQuote)) || !said.includes(plain(raw.movementQuote))) {
    return { ok: false, reason: "QUOTE_NOT_SAID" };
  }
  if (!findStreets(raw.fromQuote, corner).some((hit) => hit.streetId === raw.fromStreet)) {
    return { ok: false, reason: "STREET_NOT_IN_QUOTE" };
  }
  // Naming the corner ("at Frey and Chastain") does not say which street they came along.
  if (!approachStreetsIn(raw.fromQuote, corner).includes(raw.fromStreet)) {
    return { ok: false, reason: "NO_APPROACH_WORD" };
  }
  if (!maneuversIn(raw.movementQuote).includes(movement)) {
    return { ok: false, reason: "MOVEMENT_NOT_IN_QUOTE" };
  }
  // The street must be the one the mover came along, not where the speaker was.
  if (!approachStreetsFor(text, corner, movement).includes(raw.fromStreet)) {
    return { ok: false, reason: "NOT_THE_MOVERS_STREET" };
  }
  return { ok: true, fromStreet: raw.fromStreet, movement };
}

export type Drawn =
  | { drawn: true; fromStreet?: string; movement: Maneuver; engine: "grammar" | "model" }
  | { drawn: false; engine: "grammar" };

/**
 * What gets drawn: a checked proposal, else the grammar's own answer. The model can add a
 * movement or correct one, but a refused or missing proposal never removes the grammar's.
 */
export function withModelCheck(grammar: ParseResult, check: Check | null): Drawn {
  if (check?.ok) {
    return { drawn: true, fromStreet: check.fromStreet, movement: check.movement, engine: "model" };
  }
  if (grammar.kind === "refusal") return { drawn: false, engine: "grammar" };
  return {
    drawn: true,
    ...(grammar.fromStreet === undefined ? {} : { fromStreet: grammar.fromStreet }),
    movement: grammar.movement,
    engine: "grammar",
  };
}

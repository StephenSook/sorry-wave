// State of one voice session, as a pure reducer over AssemblyAI streaming
// events. The talk control and the arrow read this; nothing here touches the
// network or the microphone.
import type { BeginEvent, StreamingWord, TerminationEvent, TurnEvent } from "assemblyai/streaming";

/** Begin as sent on the wire: the SDK type leaves out the configuration echo. */
export type BeginMessage = BeginEvent & {
  configuration?: { model?: string | null } | null;
};

export type MintRefusal =
  "PAUSED" | "DEVICE_LIMIT" | "BUSY" | "DAILY_LIMIT" | "SPEND_LIMIT" | "UPSTREAM";

export type SpeechEvent =
  | { type: "connecting" }
  | { type: "mint_refused"; reason: MintRefusal }
  /** The browser or the person refused the microphone. No session was opened. */
  | { type: "mic_blocked" }
  | { type: "begin"; begin: BeginMessage }
  | { type: "turn"; turn: TurnEvent }
  | { type: "termination"; termination: TerminationEvent }
  | { type: "close"; code: number; reason: string }
  | { type: "error"; message: string }
  /** The person stopped before the session went live. Nothing is left open. */
  | { type: "cancelled" }
  /** The person stopped a live session and the server never confirmed the end in time. */
  | { type: "stopped" };

export type SpeechStatus =
  | "idle"
  | "connecting"
  | "live"
  | "ended"
  /** Too many sessions right now: the typed and tap paths take over. */
  | "busy"
  | "paused"
  /** The microphone was refused: the typed and tap paths take over. */
  | "mic_blocked"
  | "error";

export interface SpeechState {
  status: SpeechStatus;
  requestedModel: string;
  sessionId?: string;
  /** "unconfirmed" when Begin did not echo a model. */
  modelCheck: "pending" | "confirmed" | "unconfirmed" | "mismatch";
  /** Turns in order. A message for a known turn replaces it. */
  turns: TurnEvent[];
  sessionSeconds?: number;
  error?: string;
}

/** AssemblyAI closes with 1008 when the account opens too many sessions a minute. */
export const CLOSE_TOO_MANY_SESSIONS = 1008;
const CLOSE_NORMAL = 1000;

export function initialSpeech(requestedModel: string): SpeechState {
  return { status: "idle", requestedModel, modelCheck: "pending", turns: [] };
}

/**
 * True when Begin names a model other than the one asked for. A Begin with no model
 * echo is not a mismatch. The reducer and the stream (which stops such a session)
 * both use this, so they cannot disagree.
 */
export function isModelMismatch(begin: BeginMessage, requested: string): boolean {
  const model = begin.configuration?.model ?? undefined;
  return model !== undefined && model !== requested;
}

function settled(status: SpeechStatus): boolean {
  return (
    status === "ended" ||
    status === "busy" ||
    status === "paused" ||
    status === "mic_blocked" ||
    status === "error"
  );
}

export function speechReducer(state: SpeechState, event: SpeechEvent): SpeechState {
  switch (event.type) {
    case "connecting":
      return { ...initialSpeech(state.requestedModel), status: "connecting" };

    case "mint_refused":
      if (event.reason === "PAUSED") return { ...state, status: "paused" };
      if (event.reason === "UPSTREAM") {
        return { ...state, status: "error", error: "Voice is unavailable right now." };
      }
      return { ...state, status: "busy" };

    case "mic_blocked":
      return { ...state, status: "mic_blocked" };

    case "begin": {
      const model = event.begin.configuration?.model ?? undefined;
      const base = { ...state, sessionId: event.begin.id };
      if (model === undefined) return { ...base, status: "live", modelCheck: "unconfirmed" };
      if (isModelMismatch(event.begin, state.requestedModel)) {
        return {
          ...base,
          status: "error",
          modelCheck: "mismatch",
          error: `Speech model ${model} answered instead of ${state.requestedModel}.`,
        };
      }
      return { ...base, status: "live", modelCheck: "confirmed" };
    }

    case "turn": {
      const incoming = event.turn;
      const index = state.turns.findIndex((t) => t.turn_order === incoming.turn_order);
      if (index === -1) {
        const turns = [...state.turns, incoming].sort((a, b) => a.turn_order - b.turn_order);
        return { ...state, turns };
      }
      // An ended turn is settled; a late partial for it must not undo it.
      if (state.turns[index].end_of_turn) return state;
      const turns = state.turns.slice();
      turns[index] = incoming;
      return { ...state, turns };
    }

    case "termination":
      return {
        ...state,
        status: state.status === "error" ? "error" : "ended",
        sessionSeconds: event.termination.session_duration_seconds,
      };

    case "close":
      if (event.code === CLOSE_TOO_MANY_SESSIONS) return { ...state, status: "busy" };
      if (settled(state.status)) return state;
      if (event.code === CLOSE_NORMAL) return { ...state, status: "ended" };
      return {
        ...state,
        status: "error",
        error: `The voice connection closed (code ${event.code}).`,
      };

    case "error":
      return { ...state, status: "error", error: event.message };

    case "stopped":
      return settled(state.status) ? state : { ...state, status: "ended" };

    case "cancelled":
      // A reason already on screen (blocked mic, error) stays; otherwise start over.
      return settled(state.status) ? state : { ...state, status: "idle" };
  }
}

/**
 * Every word heard so far, in order. Words of an ended turn count as final
 * even if a word flag lags, so the arrow can commit at the end of a turn.
 */
export function transcriptWords(state: SpeechState): StreamingWord[] {
  return state.turns.flatMap((t) =>
    t.end_of_turn ? t.words.map((w) => ({ ...w, word_is_final: true })) : t.words,
  );
}

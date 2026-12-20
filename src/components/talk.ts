// The talk control's state, outside React: a voice session (turns.ts reducer), what the
// last account came to, and whether voice is off for this visit. TalkControl.tsx draws it.
// Nothing here writes to the server. The only network call on this path is the token
// mint the caller passes in, made by startSpeech after the microphone opens.
import {
  parseFinal,
  parsePartial,
  type Movement,
  type PartialParse,
} from "../../convex/parse/grammar";
import type { CornerLexicon, Word } from "../../convex/parse/lexicon";
import type { MintResult } from "../../convex/speech";
import type { SpeechSession, StartSpeech } from "../speech/stream";
import { timeStep } from "../speech/trace";
import {
  initialSpeech,
  speechReducer,
  transcriptWords,
  type MintRefusal,
  type SpeechEvent,
  type SpeechState,
} from "../speech/turns";
import type { StampKind } from "./Stamp";

/** The model convex/speech.ts mints tokens for. talk.test.ts checks the two agree. */
export const SPEECH_MODEL = "assemblyai-stt-3-7-realtime";

/**
 * Ended turns heard with no movement in them before the session stops anyway. One pause
 * mid-story ("so, um") keeps listening; a second ends the session so the microphone and
 * the paid stream do not run on to the 180 s cap.
 */
export const TURNS_WITHOUT_RESULT = 2;

export type Engine = "voice" | "typed";

/** Why the last account did not land on the corner. */
export type Missed = { kind: "SAY_WHICH_STREET" } | { kind: "NO_MOVEMENT" } | { kind: "NOTHING" };

export interface TalkState {
  speech: SpeechState;
  /** Voice is off for the rest of this visit: the pause switch, or the day's cap. */
  voiceOff?: "PAUSED" | "CAP";
  missed?: Missed;
  /** How the last account landed, until the next voice session starts. */
  landed?: Engine;
  /** True once this session's words have gone to the caller, or a typed account replaced them. */
  reported: boolean;
  /**
   * The typed box: closed, opened by its own button, opened because voice could not be used,
   * or opened by Try the sample with the sample in it. Once open it stays open, so it never
   * vanishes while the person is typing.
   */
  typed: "closed" | "asked" | "fallback" | "sample";
}

export function initialTalk(): TalkState {
  return { speech: initialSpeech(SPEECH_MODEL), reported: false, typed: "closed" };
}

function voiceOffFor(reason: MintRefusal): TalkState["voiceOff"] {
  if (reason === "PAUSED") return "PAUSED";
  if (reason === "DAILY_LIMIT" || reason === "SPEND_LIMIT") return "CAP";
  return undefined;
}

export function talkReducer(state: TalkState, event: SpeechEvent): TalkState {
  const speech = speechReducer(state.speech, event);
  if (event.type === "connecting") {
    return { ...state, speech, missed: undefined, landed: undefined, reported: false };
  }
  if (event.type === "mint_refused") {
    return { ...state, speech, voiceOff: voiceOffFor(event.reason) ?? state.voiceOff };
  }
  return { ...state, speech };
}

/** Every word heard so far, in the grammar's shape. */
export function heardWords(speech: SpeechState): Word[] {
  return transcriptWords(speech).map((w) => ({
    text: w.text,
    start: w.start,
    end: w.end,
    confidence: w.confidence,
    word_is_final: w.word_is_final,
  }));
}

/** The words as one line, joined the way the grammar joins them. */
export function textOf(words: Word[]): string {
  return words
    .map((w) => w.text)
    .join(" ")
    .trim();
}

/**
 * True when a live session should stop now: a turn has ended, and either the ended turns
 * say a movement (or name a street this corner lacks), or TURNS_WITHOUT_RESULT turns have
 * ended with nothing to draw.
 */
export function autoStopDue(speech: SpeechState, corner: CornerLexicon): boolean {
  if (speech.status !== "live") return false;
  const turns = speech.turns.filter((t) => t.end_of_turn);
  if (turns.length === 0) return false;
  if (turns.length >= TURNS_WITHOUT_RESULT) return true;
  const result = parseFinal(textOf(heardWords({ ...speech, turns })), corner);
  return !(result.kind === "refusal" && result.reason === "NO_MOVEMENT");
}

export type Outcome = { kind: "movement"; movement: Movement } | { kind: "missed"; missed: Missed };

/** What one finished account comes to, through the same parseFinal for voice and typing. */
export function outcomeOf(heard: string, corner: CornerLexicon): Outcome {
  if (heard.trim() === "") return { kind: "missed", missed: { kind: "NOTHING" } };
  const result = timeStep("parse.movement", () => parseFinal(heard, corner));
  if (result.kind === "movement") return { kind: "movement", movement: result };
  return { kind: "missed", missed: { kind: result.reason } };
}

export interface Notice {
  stamp?: StampKind;
  line: string;
  /** True when the typed box should open, because voice cannot be used right now. */
  openTyped: boolean;
}

export const LINES = {
  micBlocked: "Allow the microphone in your browser, or type it below.",
  busy: "Voice is busy. Try again in a minute, or type it below.",
  paused: "Voice is paused. Type what happened below.",
  cap: "Voice is off for today. Type what happened below.",
  unavailable: "Voice is unavailable right now.",
  couldNotStart: "Voice could not start. Type it below.",
  noMovement: "Say how they moved, like turning right or going straight.",
  nothing: "Nothing heard. Try again, or type it below.",
} as const;

/** "Say A or B." or "Say A, B or C.": the corner's own street names. */
function sayWhichStreet(corner: CornerLexicon): string {
  const names = corner.streets.map((s) => s.name);
  if (names.length <= 1) return `Say ${names.join("")}.`;
  return `Say ${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}.`;
}

/** The one stamp and line to show for the current state, or null for none. */
export function noticeOf(state: TalkState, corner: CornerLexicon): Notice | null {
  if (state.landed) return null;
  if (state.missed?.kind === "SAY_WHICH_STREET") {
    return { stamp: "SAY_WHICH_STREET", line: sayWhichStreet(corner), openTyped: false };
  }
  if (state.missed?.kind === "NO_MOVEMENT") return { line: LINES.noMovement, openTyped: false };
  if (state.missed?.kind === "NOTHING") return { line: LINES.nothing, openTyped: false };
  if (state.voiceOff === "PAUSED") return { stamp: "PAUSED", line: LINES.paused, openTyped: true };
  if (state.voiceOff === "CAP") return { line: LINES.cap, openTyped: true };
  switch (state.speech.status) {
    case "mic_blocked":
      return { stamp: "MIC_BLOCKED", line: LINES.micBlocked, openTyped: true };
    case "busy":
      return { stamp: "BUSY", line: LINES.busy, openTyped: true };
    case "paused":
      return { stamp: "PAUSED", line: LINES.paused, openTyped: true };
    case "error":
      return { line: state.speech.error ?? LINES.unavailable, openTyped: true };
    default:
      return null;
  }
}

export interface TalkHandlers {
  corner: CornerLexicon;
  /**
   * One account landed. `words` carries the voice path's word times; a typed account has
   * none. `heard` is the exact text parsed, for the consent sheet.
   */
  onMovement: (
    movement: Movement,
    engine: Engine,
    words: Word[] | undefined,
    heard: string,
  ) => void;
  /** Each change to the words heard, with the grammar's draft, so the arrow can follow. */
  onPartial?: (partial: PartialParse, words: Word[]) => void;
  /** A voice session is starting: the microphone is about to open. */
  onStart?: () => void;
  /**
   * A voice session that was starting or live is over: STOPPED when it ended (the person
   * pressed Stop, it stopped by itself, or it failed), CANCELLED when the person switched to
   * another way in. Called once per session, before its account is reported.
   */
  onStop?: (reason: "STOPPED" | "CANCELLED") => void;
}

export interface VoiceStart {
  start: (options: StartSpeech) => Promise<SpeechSession | null>;
  mint: () => Promise<MintResult>;
  keyterms: string[];
}

export interface TalkStore {
  getState(): TalkState;
  subscribe(listener: () => void): () => void;
  setHandlers(handlers: TalkHandlers): void;
  /** The talk button: starts a session, or stops the one that is starting or live. */
  press(voice: VoiceStart): void;
  /** A typed account. It replaces any voice session still running. */
  submitTyped(text: string): void;
  /**
   * The person chose another way in (tap, a recorded example). Ends a voice session that is
   * starting or live, and nothing it still sends reaches the state or the handlers.
   */
  stop(): void;
  /** The "Type it" button. Opening is all it does: an open box stays open. */
  openTyped(): void;
  /**
   * The "Try the sample" button: the box opens, without taking focus from the step the
   * sample opens, and the sample is drawn as if typed.
   */
  trySample(text: string): void;
  /** Releases the microphone if a session is open. */
  dispose(): void;
}

export function createTalkStore(first: TalkHandlers): TalkStore {
  let state = initialTalk();
  let handlers = first;
  let controller: AbortController | undefined;
  const listeners = new Set<() => void>();

  const set = (next: TalkState) => {
    // Voice cannot be used right now: open the typed box, and keep it open.
    const fallback = next.typed === "closed" && noticeOf(next, handlers.corner)?.openTyped;
    state = fallback ? { ...next, typed: "fallback" } : next;
    for (const listener of listeners) listener();
  };

  const active = () => state.speech.status === "connecting" || state.speech.status === "live";

  /**
   * Ends the current session for good: its events stop reaching dispatch first, then the
   * abort releases the microphone and the paid stream. A turn the socket was still sending
   * (stream.ts lets one through while it shuts down) is dropped here.
   */
  const detach = () => {
    const held = controller;
    controller = undefined;
    held?.abort();
  };

  /** Ends a starting or live session and clears its words, as if it never started. */
  const endSession = () => {
    const wasActive = active();
    detach();
    if (!wasActive) return;
    set({ ...state, speech: initialSpeech(SPEECH_MODEL), reported: true });
    handlers.onStop?.("CANCELLED");
  };

  /** Reports a finished voice session once: its Movement, or why it did not land. */
  const finish = () => {
    const words = heardWords(state.speech);
    const heard = textOf(words);
    const outcome = outcomeOf(heard, handlers.corner);
    if (outcome.kind === "movement") {
      set({ ...state, reported: true, missed: undefined, landed: "voice" });
      handlers.onMovement(outcome.movement, "voice", words, heard);
    } else {
      set({ ...state, reported: true, missed: outcome.missed, landed: undefined });
    }
  };

  const dispatch = (event: SpeechEvent) => {
    const wasActive = active();
    set(talkReducer(state, event));
    if (event.type === "turn") {
      const words = heardWords(state.speech);
      handlers.onPartial?.(parsePartial(words, handlers.corner), words);
      if (autoStopDue(state.speech, handlers.corner)) controller?.abort();
    }
    if (wasActive && !active()) handlers.onStop?.("STOPPED");
    if (state.speech.status === "ended" && !state.reported) finish();
  };

  const store: TalkStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setHandlers(next) {
      handlers = next;
    },
    press({ start, mint, keyterms }) {
      if (state.voiceOff) return;
      if (active()) {
        controller?.abort();
        return;
      }
      const mine = new AbortController();
      controller = mine;
      const report = (event: SpeechEvent) => {
        // A session the person has already replaced reports nothing more.
        if (controller === mine) dispatch(event);
      };
      handlers.onStart?.();
      // startSpeech reports its own failures and resolves; a start that rejects anyway
      // must not leave the control stuck on "Starting".
      start({ dispatch: report, mint, keyterms, signal: mine.signal }).catch(() =>
        report({ type: "error", message: LINES.couldNotStart }),
      );
    },
    submitTyped(text) {
      const heard = text.trim();
      if (heard === "") return;
      // The typed account wins; the voice session ends and its words are dropped.
      endSession();
      const outcome = outcomeOf(heard, handlers.corner);
      if (outcome.kind === "movement") {
        set({ ...state, reported: true, missed: undefined, landed: "typed" });
        handlers.onMovement(outcome.movement, "typed", undefined, heard);
      } else {
        set({ ...state, missed: outcome.missed, landed: undefined });
      }
    },
    stop: endSession,
    openTyped() {
      if (state.typed === "closed") set({ ...state, typed: "asked" });
    },
    trySample(text) {
      if (state.typed === "closed") set({ ...state, typed: "sample" });
      store.submitTyped(text);
    },
    dispose() {
      detach();
    },
  };
  return store;
}

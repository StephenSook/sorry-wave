import { describe, expect, it } from "vitest";
import {
  initialSpeech,
  isModelMismatch,
  speechReducer,
  transcriptWords,
  type SpeechEvent,
} from "./turns";

const MODEL = "assemblyai-stt-3-7-realtime";

function word(text: string, final: boolean, i = 0) {
  return { text, start: i * 300, end: i * 300 + 250, confidence: 0.9, word_is_final: final };
}

function turn(order: number, words: ReturnType<typeof word>[], endOfTurn = false): SpeechEvent {
  return {
    type: "turn",
    turn: {
      type: "Turn",
      turn_order: order,
      turn_is_formatted: false,
      end_of_turn: endOfTurn,
      end_of_turn_confidence: 0.5,
      transcript: words.map((w) => w.text).join(" "),
      words,
    },
  };
}

function run(events: SpeechEvent[]) {
  return events.reduce(speechReducer, initialSpeech(MODEL));
}

describe("speechReducer", () => {
  it("goes live on Begin and keeps the session id", () => {
    const s = run([
      { type: "connecting" },
      { type: "begin", begin: { type: "Begin", id: "sess-1", expires_at: 0 } },
    ]);
    expect(s.status).toBe("live");
    expect(s.sessionId).toBe("sess-1");
    expect(s.modelCheck).toBe("unconfirmed");
  });

  it("raises a visible error when Begin reports a different model", () => {
    const s = run([
      {
        type: "begin",
        begin: {
          type: "Begin",
          id: "sess-2",
          expires_at: 0,
          configuration: { model: "universal-streaming-english" },
        },
      },
    ]);
    expect(s.status).toBe("error");
    expect(s.modelCheck).toBe("mismatch");
    expect(s.error).toContain("universal-streaming-english");
  });

  it("calls it a mismatch only when Begin names a different model", () => {
    const begin = { type: "Begin" as const, id: "s", expires_at: 0 };
    expect(isModelMismatch(begin, MODEL)).toBe(false);
    expect(isModelMismatch({ ...begin, configuration: null }, MODEL)).toBe(false);
    expect(isModelMismatch({ ...begin, configuration: { model: null } }, MODEL)).toBe(false);
    expect(isModelMismatch({ ...begin, configuration: { model: MODEL } }, MODEL)).toBe(false);
    expect(isModelMismatch({ ...begin, configuration: { model: "other" } }, MODEL)).toBe(true);
  });

  it("confirms the model when Begin echoes the one asked for", () => {
    const s = run([
      {
        type: "begin",
        begin: { type: "Begin", id: "s", expires_at: 0, configuration: { model: MODEL } },
      },
    ]);
    expect(s.status).toBe("live");
    expect(s.modelCheck).toBe("confirmed");
  });

  it("replaces a turn with each new message for the same turn", () => {
    const s = run([
      turn(0, [word("a", true), word("car", false, 1)]),
      turn(0, [word("a", true), word("car", true, 1), word("turning", false, 2)]),
    ]);
    expect(s.turns).toHaveLength(1);
    expect(transcriptWords(s).map((w) => w.text)).toEqual(["a", "car", "turning"]);
  });

  it("keeps earlier turns and appends a new one", () => {
    const s = run([
      turn(0, [word("a", true), word("car", true, 1)], true),
      turn(1, [word("turning", false)]),
    ]);
    expect(s.turns.map((t) => t.turn_order)).toEqual([0, 1]);
    expect(transcriptWords(s).map((w) => w.text)).toEqual(["a", "car", "turning"]);
  });

  it("marks words of an ended turn final even if a word flag lags", () => {
    const s = run([turn(0, [word("a", true), word("car", false, 1)], true)]);
    expect(transcriptWords(s).every((w) => w.word_is_final)).toBe(true);
  });

  it("ignores a late message for a turn already ended", () => {
    const s = run([
      turn(0, [word("a", true), word("car", true, 1)], true),
      turn(0, [word("a", false)]),
    ]);
    expect(transcriptWords(s).map((w) => w.text)).toEqual(["a", "car"]);
  });

  it("goes BUSY on close code 1008", () => {
    const s = run([
      { type: "begin", begin: { type: "Begin", id: "s", expires_at: 0 } },
      { type: "close", code: 1008, reason: "Too many concurrent sessions" },
    ]);
    expect(s.status).toBe("busy");
  });

  it("goes BUSY when the mint is refused for load, and PAUSED when paused", () => {
    expect(run([{ type: "mint_refused", reason: "BUSY" }]).status).toBe("busy");
    expect(run([{ type: "mint_refused", reason: "DEVICE_LIMIT" }]).status).toBe("busy");
    expect(run([{ type: "mint_refused", reason: "DAILY_LIMIT" }]).status).toBe("busy");
    expect(run([{ type: "mint_refused", reason: "SPEND_LIMIT" }]).status).toBe("busy");
    expect(run([{ type: "mint_refused", reason: "PAUSED" }]).status).toBe("paused");
    expect(run([{ type: "mint_refused", reason: "UPSTREAM" }]).status).toBe("error");
  });

  it("says the mic is blocked, and a late close does not hide it", () => {
    const s = run([
      { type: "connecting" },
      { type: "mic_blocked" },
      { type: "close", code: 1006, reason: "" },
    ]);
    expect(s.status).toBe("mic_blocked");
    expect(s.error).toBeUndefined();
  });

  it("goes back to idle when startup is cancelled, but keeps a settled status", () => {
    expect(run([{ type: "connecting" }, { type: "cancelled" }]).status).toBe("idle");
    const blocked = run([{ type: "connecting" }, { type: "mic_blocked" }, { type: "cancelled" }]);
    expect(blocked.status).toBe("mic_blocked");
  });

  it("ends cleanly on Termination and records billed seconds", () => {
    const s = run([
      { type: "begin", begin: { type: "Begin", id: "s", expires_at: 0 } },
      {
        type: "termination",
        termination: {
          type: "Termination",
          audio_duration_seconds: 7,
          session_duration_seconds: 9,
        },
      },
      { type: "close", code: 1000, reason: "" },
    ]);
    expect(s.status).toBe("ended");
    expect(s.sessionSeconds).toBe(9);
  });

  it("treats an unexpected close as an error, keeping the words", () => {
    const s = run([
      { type: "begin", begin: { type: "Begin", id: "s", expires_at: 0 } },
      turn(0, [word("a", true)]),
      { type: "close", code: 1006, reason: "" },
    ]);
    expect(s.status).toBe("error");
    expect(transcriptWords(s)).toHaveLength(1);
  });
});

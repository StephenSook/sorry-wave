import { afterEach, describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { SPEECH_MODEL as SERVER_MODEL } from "../../convex/speech";
import { initialSpeech, speechReducer, type SpeechEvent } from "../speech/turns";
import { turnOf } from "../test/speechFakes";
import { setTimingWriter } from "../speech/trace";
import { autoStopDue, initialTalk, noticeOf, outcomeOf, SPEECH_MODEL, talkReducer } from "./talk";

const ATLANTIC_FLATBUSH = CORNER_LEXICONS["nyc-atlantic-flatbush"];
const CHASTAIN_FREY = CORNER_LEXICONS["ga-chastain-frey"];

function live(...events: SpeechEvent[]) {
  return [
    { type: "connecting" } as SpeechEvent,
    { type: "begin", begin: { type: "Begin", id: "s", expires_at: 0 } } as SpeechEvent,
    ...events,
  ].reduce(speechReducer, initialSpeech(SPEECH_MODEL));
}

describe("talk", () => {
  it("asks for the model the server mints tokens for", () => {
    expect(SPEECH_MODEL).toBe(SERVER_MODEL);
  });

  it("stops at the end of a turn only when the words give a movement or a street refusal", () => {
    const partial = live({ type: "turn", turn: turnOf(0, "a car turning right", false) });
    expect(autoStopDue(partial, ATLANTIC_FLATBUSH)).toBe(false);

    const said = live({ type: "turn", turn: turnOf(0, "a car turning right hit me", true) });
    expect(autoStopDue(said, ATLANTIC_FLATBUSH)).toBe(true);

    const vague = live({ type: "turn", turn: turnOf(0, "so um", true) });
    expect(autoStopDue(vague, ATLANTIC_FLATBUSH)).toBe(false);

    const twice = live(
      { type: "turn", turn: turnOf(0, "so um", true) },
      { type: "turn", turn: turnOf(1, "it was scary", true) },
    );
    expect(autoStopDue(twice, ATLANTIC_FLATBUSH)).toBe(true);

    const elsewhere = live({
      type: "turn",
      turn: turnOf(0, "a car turning left from Main Street", true),
    });
    expect(autoStopDue(elsewhere, ATLANTIC_FLATBUSH)).toBe(true);
  });

  it("waits for a correction after an ended pause and an unfinished movement", () => {
    const pause: SpeechEvent = { type: "turn", turn: turnOf(0, "so um", true) };
    const mid = live(pause, { type: "turn", turn: turnOf(1, "a car turning left", false) });
    expect(autoStopDue(mid, ATLANTIC_FLATBUSH)).toBe(false);
    const corrected = speechReducer(mid, {
      type: "turn",
      turn: turnOf(1, "a car turning left sorry my right", true),
    });
    expect(autoStopDue(corrected, ATLANTIC_FLATBUSH)).toBe(true);
  });

  it("never stops a session that is not live", () => {
    const ended = speechReducer(
      live({ type: "turn", turn: turnOf(0, "a car turning right", true) }),
      {
        type: "stopped",
      },
    );
    expect(autoStopDue(ended, ATLANTIC_FLATBUSH)).toBe(false);
  });

  it("keeps voice off for the visit once the pause switch or the daily cap refuses a token", () => {
    const paused = talkReducer(initialTalk(), { type: "mint_refused", reason: "PAUSED" });
    expect(paused.voiceOff).toBe("PAUSED");
    expect(talkReducer(paused, { type: "connecting" }).voiceOff).toBe("PAUSED");
    expect(
      talkReducer(initialTalk(), { type: "mint_refused", reason: "SPEND_LIMIT" }).voiceOff,
    ).toBe("CAP");
    expect(
      talkReducer(initialTalk(), { type: "mint_refused", reason: "DAILY_LIMIT" }).voiceOff,
    ).toBe("CAP");
    expect(talkReducer(initialTalk(), { type: "mint_refused", reason: "BUSY" }).voiceOff).toBe(
      undefined,
    );
  });

  it("names every street at the corner when it asks which street", () => {
    const state = { ...initialTalk(), missed: { kind: "SAY_WHICH_STREET" as const } };
    expect(noticeOf(state, CHASTAIN_FREY)?.line).toBe(
      "Say Chastain Rd, Frey Rd or Barrett Lakes Blvd.",
    );
    expect(noticeOf(state, ATLANTIC_FLATBUSH)?.line).toBe("Say Atlantic Ave or Flatbush Ave.");
  });
});

describe("outcomeOf timing", () => {
  afterEach(() => setTimingWriter(() => {}));

  it("writes one parse.movement sample per finished telling, and none for no words", () => {
    const write = vi.fn();
    setTimingWriter(write);
    const outcome = outcomeOf("a car coming from Chastain turned right onto Frey", CHASTAIN_FREY);
    expect(outcome.kind).toBe("movement");
    expect(outcomeOf("   ", CHASTAIN_FREY).kind).toBe("missed");
    expect(write.mock.calls).toEqual([[{ name: "parse.movement", ms: expect.any(Number) }]]);
  });
});

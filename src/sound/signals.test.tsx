import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { UnconfiguredApp } from "../App";
import { TalkControl } from "../components/TalkControl";
import { VoiceArrow } from "../components/VoiceArrow";
import { ARROW_LAND_EVENT } from "../corner/useLandSignal";
import { ARROW_LAND_MARK, markLand, markLit, PILE_LIT_MARK } from "../motion/probe";
import { setSound } from "../prefs/sound";
import { play as replay } from "../speech/replay";
import { startSpeech } from "../speech/stream";
import { fakeVoice, turnOf } from "../test/speechFakes";
import { disableSound } from "./cues";
import { FakeAudio } from "./fakeAudio";

beforeEach(() => {
  FakeAudio.constructed.mockClear();
  vi.stubGlobal("AudioContext", FakeAudio);
});

afterEach(() => {
  disableSound();
  performance.clearMarks(ARROW_LAND_MARK);
  performance.clearMarks(PILE_LIT_MARK);
  vi.restoreAllMocks();
});

function pressSound() {
  fireEvent.click(screen.getByRole("button", { name: /^Sound\b/ }));
}

function turnOn(): FakeAudio {
  pressSound();
  expect(FakeAudio.constructed).toHaveBeenCalledOnce();
  return FakeAudio.constructed.mock.calls[0][0];
}

function land() {
  markLand();
  window.dispatchEvent(new CustomEvent(ARROW_LAND_EVENT));
}

it("a saved Sound choice waits for the first press anywhere before it makes a context", () => {
  setSound(true);
  render(<UnconfiguredApp />);
  land();
  expect(FakeAudio.constructed).not.toHaveBeenCalled();
  fireEvent.pointerDown(document.body);
  expect(FakeAudio.constructed).toHaveBeenCalledOnce();
  const audio: FakeAudio = FakeAudio.constructed.mock.calls[0][0];
  land();
  expect(audio.starts).toEqual([392]);
  fireEvent.keyDown(document.body, { key: "a" });
  expect(FakeAudio.constructed).toHaveBeenCalledOnce();
  setSound(false);
});

it("creates one context on the Sound press and follows each land and first lit frame", () => {
  render(<UnconfiguredApp />);
  land();
  markLit();
  expect(FakeAudio.constructed).not.toHaveBeenCalled();
  const audio = turnOn();
  expect(audio.resume).toHaveBeenCalledOnce();
  expect(audio.starts).toEqual([]);
  land();
  expect(audio.starts).toEqual([392]);
  markLit();
  markLit();
  expect(audio.starts).toEqual([392, 587]);
  pressSound();
  land();
  markLit();
  expect(audio.starts).toEqual([392, 587]);
  expect(audio.close).toHaveBeenCalledOnce();
});

it("never opens a context on reload, a preference update or a visibility change", () => {
  setSound(true);
  render(<UnconfiguredApp />);
  expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute("aria-pressed", "true");
  act(() => setSound(false));
  act(() => setSound(true));
  document.dispatchEvent(new Event("visibilitychange"));
  land();
  expect(FakeAudio.constructed).not.toHaveBeenCalled();
});

it("drops hidden signals and stops if another tab turns sound off", () => {
  render(<UnconfiguredApp />);
  const audio = turnOn();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  land();
  markLit();
  expect(audio.starts).toEqual([]);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  land();
  localStorage.setItem("sw:sound", "off");
  fireEvent(window, new StorageEvent("storage", { key: "sw:sound" }));
  land();
  expect(audio.starts).toEqual([392]);
  expect(audio.close).toHaveBeenCalledOnce();
});

function renderTalk(micRefused = false) {
  const voice = fakeVoice({ micRefused });
  const view = render(
    <TalkControl
      corner={CORNER_LEXICONS["nyc-atlantic-flatbush"]}
      keyterms={[]}
      mint={voice.mint}
      onMovement={vi.fn()}
      start={(options) =>
        startSpeech({ ...options, openMic: voice.openMic, loadSdk: async () => voice.sdk })
      }
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tell what happened" }));
  return { voice, ...view };
}

it("mutes while starting and listening, even if Sound turns on during capture", async () => {
  render(<UnconfiguredApp />);
  const { voice, unmount } = renderTalk();
  const audio = turnOn();
  land();
  await screen.findByText("Listening");
  act(() => voice.turn(turnOf(0, "a car", false)));
  land();
  markLit();
  expect(audio.starts).toEqual([]);
  unmount();
  land();
  expect(audio.starts).toEqual([392]);
});

it("sounds the error after releasing a refused microphone", async () => {
  render(<UnconfiguredApp />);
  const audio = turnOn();
  renderTalk(true);
  await screen.findByText(/allow the microphone/i);
  expect(audio.starts).toEqual([330]);
});

it("allows the next land as soon as the spoken movement ends", async () => {
  render(<UnconfiguredApp />);
  const audio = turnOn();
  const { voice } = renderTalk();
  await screen.findByText("Listening");
  land();
  await act(async () => voice.turn(turnOf(0, "a car turning right", true)));
  await screen.findByRole("button", { name: "Tell what happened" });
  land();
  expect(audio.starts).toEqual([392]);
});

it("ticks on a movement update but leaves a landed arrow to the land signal", () => {
  render(<UnconfiguredApp />);
  const audio = turnOn();
  const moves = [{ fromLeg: "west", toLeg: "east", arc: [-10, 0, 0, 0, 10, 0] }];
  const arrow = render(<VoiceArrow moves={moves} engine="typed" look="solid" />);
  expect(audio.starts).toEqual([880]);
  arrow.rerender(<VoiceArrow moves={moves} engine="typed" look="landed" />);
  expect(audio.starts).toEqual([880]);
});

it("mutes each recorded word and releases on completion or cancellation", async () => {
  render(<UnconfiguredApp />);
  const audio = turnOn();
  const fixture = { slug: "test", words: [{ text: "turn", start: 0, end: 10 }] };
  await replay(fixture, land);
  expect(audio.starts).toEqual([]);
  land();
  const stop = new AbortController();
  const playing = replay(fixture, land, stop.signal);
  land();
  stop.abort();
  expect(await playing).toBe(false);
  land();
  expect(audio.starts).toEqual([392, 392]);
});

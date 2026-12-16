import { afterEach, expect, it, vi } from "vitest";
import { disableSound, enableSound, muteSound, play } from "./cues";
import { FakeAudio } from "./fakeAudio";

function enable() {
  const audio = new FakeAudio();
  enableSound(() => audio as unknown as AudioContext);
  return audio;
}

afterEach(() => {
  disableSound();
  vi.restoreAllMocks();
});

it("schedules four distinct, short sine cues with a quiet attack and release", () => {
  const audio = enable();
  for (const cue of ["tick", "land", "match", "error"] as const) play(cue);
  expect(new Set(audio.starts).size).toBe(4);
  for (const [i, { value: tone }] of audio.createOscillator.mock.results.entries()) {
    const gain = audio.createGain.mock.results[i].value;
    expect(tone.type).toBe("sine");
    expect(tone.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalledWith(audio.destination);
    expect(tone.start).toHaveBeenCalledWith(audio.currentTime);
    const end = tone.stop.mock.calls[0][0];
    expect(end).toBeGreaterThanOrEqual(audio.currentTime + 0.06);
    expect(end).toBeLessThanOrEqual(audio.currentTime + 0.25);
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0, audio.currentTime);
    const ramps = gain.gain.linearRampToValueAtTime.mock.calls;
    expect(ramps[0][0]).toBeGreaterThan(0);
    expect(ramps[0][0]).toBeLessThanOrEqual(0.08);
    expect(ramps.at(-1)).toEqual([0, end]);
  }
});

it("limits ticks to one per 120 ms without delaying a land", () => {
  const audio = enable();
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  play("tick");
  now.mockReturnValue(119);
  play("tick");
  play("land");
  expect(audio.starts).toHaveLength(2);
  now.mockReturnValue(120);
  play("tick");
  expect(audio.starts).toHaveLength(3);
});

it("cuts off a playing tone and waits for all microphone and replay mutes to end", () => {
  const audio = enable();
  play("land");
  const releaseMic = muteSound();
  expect(audio.createOscillator.mock.results[0].value.stop).toHaveBeenLastCalledWith();
  const releaseReplay = muteSound();
  releaseMic();
  play("match");
  expect(audio.starts).toHaveLength(1);
  releaseReplay();
  play("match");
  expect(audio.starts).toHaveLength(2);
});

it("suspends while hidden, resumes when visible, and stops watching when off", () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const audio = enable();
  expect(audio.resume).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  play("land");
  expect(audio.suspend).toHaveBeenCalledOnce();
  expect(audio.starts).toEqual([]);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(audio.resume).toHaveBeenCalledTimes(2);
  play("land");
  disableSound();
  document.dispatchEvent(new Event("visibilitychange"));
  play("land");
  expect(audio.close).toHaveBeenCalledOnce();
  expect(audio.resume).toHaveBeenCalledTimes(2);
  expect(audio.starts).toHaveLength(1);
});

it("stays silent if the browser cannot open an audio context", () => {
  enableSound(() => {
    throw new Error("Audio unavailable");
  });
  play("error");
  const audio = enable();
  play("land");
  expect(audio.starts).toHaveLength(1);
});

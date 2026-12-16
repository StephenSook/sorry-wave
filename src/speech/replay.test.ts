import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasReplay, parseFixture, play, replayFrames, type ReplayFixture } from "./replay";

// TEST DATA: word times made up to check the replay clock. Not anyone's account, and never
// shipped: a real fixture is a consented recording's redacted words (data/replay/<slug>.json).
const FIXTURE: ReplayFixture = {
  slug: "chi-halsted-roosevelt",
  words: [
    { text: "a", start: 0, end: 200 },
    { text: "car", start: 250, end: 600 },
    { text: "turning", start: 700, end: 1100 },
    { text: "left", start: 1150, end: 1500 },
  ],
};

describe("replayFrames", () => {
  it("adds each word at the time it ended, every word final", () => {
    const frames = replayFrames(FIXTURE);
    expect(frames.map((f) => f.atMs)).toEqual([200, 600, 1100, 1500]);
    expect(frames[2].words.map((w) => w.text)).toEqual(["a", "car", "turning"]);
    expect(frames.every((f) => f.words.every((w) => w.word_is_final))).toBe(true);
  });
});

describe("play", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("plays the words at their real timings", async () => {
    const seen: [number, number][] = [];
    const start = Date.now();
    const done = play(FIXTURE, (words) => seen.push([Date.now() - start, words.length]));
    await vi.advanceTimersByTimeAsync(1100);
    expect(seen).toEqual([
      [200, 1],
      [600, 2],
      [1100, 3],
    ]);
    await vi.advanceTimersByTimeAsync(400);
    await expect(done).resolves.toBe(true);
    expect(seen.at(-1)).toEqual([1500, 4]);
  });

  it("stops when aborted, and says it did not finish", async () => {
    const seen: number[] = [];
    const abort = new AbortController();
    const done = play(FIXTURE, (words) => seen.push(words.length), abort.signal);
    await vi.advanceTimersByTimeAsync(700);
    abort.abort();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(done).resolves.toBe(false);
    expect(seen).toEqual([1, 2]);
  });
});

describe("fixtures", () => {
  it("accepts only a consented recording for the same corner, with ordered word times", () => {
    const ok = { slug: "chi-halsted-roosevelt", consented: true, words: FIXTURE.words };
    expect(parseFixture(ok, "chi-halsted-roosevelt")).toEqual(FIXTURE);
    expect(parseFixture({ ...ok, consented: false }, "chi-halsted-roosevelt")).toBeNull();
    expect(parseFixture(ok, "nyc-atlantic-flatbush")).toBeNull();
    const backwards = { ...ok, words: [...FIXTURE.words].reverse() };
    expect(parseFixture(backwards, "chi-halsted-roosevelt")).toBeNull();
    expect(parseFixture({ ...ok, words: [] }, "chi-halsted-roosevelt")).toBeNull();
  });

  it("has no recording for any corner yet, so the replay button stays hidden", () => {
    for (const slug of ["chi-halsted-roosevelt", "nyc-atlantic-flatbush", "ga-chastain-frey"]) {
      expect(hasReplay(slug)).toBe(false);
    }
  });
});

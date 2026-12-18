import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { scrub, scrubSteps, type Scrubbed } from "../../convex/parse/scrub";
import { scrubInSlices } from "./slicedScrub";

// Made-up pieces of a telling: names, plates, phone numbers, days, times, the corner's streets
// and moves, in the shapes speech to text writes them. None is anyone's real words.
const PIECES = [
  "Ana Lee",
  "maria lopez",
  "my name is Jordan",
  "with Frey Smith",
  "KJH 4821",
  "tag 482 9915",
  "plate ABC1234",
  "555-0142",
  "(312) 555-0199",
  "on Monday",
  "last friday night",
  "Dec 17",
  "on the 3rd of May",
  "12/17/2026",
  "at 7:30 pm",
  "at 730",
  "around 5 or 6 pm",
  "half past six",
  "in the morning",
  "Halsted",
  "Roosevelt Rd",
  "Flatbush Ave",
  "near the Target",
  "a car",
  "a bus turning left",
  "turned right",
  "made a U turn",
  "almost hit me",
  "and",
  "then",
  "sorry",
  ",",
  ".",
  "!",
];

/** A seeded generator (mulberry32), so every run checks the same tellings. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tellings(count: number, seed: number): string[] {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  return Array.from({ length: count }, () => {
    const words = Array.from({ length: 3 + Math.floor(next() * 12) }, () => {
      const piece = pick(PIECES);
      const casing = next();
      return casing < 0.15 ? piece.toUpperCase() : casing < 0.3 ? piece.toLowerCase() : piece;
    });
    return words.join(next() < 0.8 ? " " : "  ");
  });
}

const CORNERS = Object.values(CORNER_LEXICONS);

describe("scrubSteps", () => {
  it("spreads the patterns over its steps, a few at most in any one step", () => {
    // Each pattern's first run compiles it, so a step that runs many patterns is a long task.
    const exec = RegExp.prototype.exec;
    let ran = new Set<string>();
    const spy = vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (
      this: RegExp,
      text: string,
    ) {
      ran.add(`/${this.source}/${this.flags}`);
      return exec.call(this, text);
    });
    try {
      for (const corner of CORNERS) {
        for (const text of tellings(5, 7)) {
          const all = new Set<string>();
          let most = 0;
          let count = 0;
          const steps = scrubSteps(text, { corner });
          for (let done = false; !done; count++) {
            ran = new Set();
            done = steps.next().done === true;
            most = Math.max(most, ran.size);
            ran.forEach((pattern) => all.add(pattern));
          }
          expect(all.size, text).toBeGreaterThan(50);
          expect(count, text).toBeGreaterThanOrEqual(40);
          expect(most, text).toBeLessThanOrEqual(12);
        }
      }
    } finally {
      spy.mockRestore();
    }
  });
});

describe("scrubInSlices", () => {
  let now = 0;
  beforeEach(() => {
    // 400 tellings of about 60 steps each take more timers than the default limit of 10,000.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], loopLimit: 50_000 });
    // Each reading of the clock moves it 10 ms, so every slice runs one step and stops.
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
  });
  afterEach(() => {
    vi.mocked(performance.now).mockRestore();
    vi.useRealTimers();
  });

  it("gives what scrub() gives for 400 made-up tellings, all running at once a step at a time", () => {
    const texts = tellings(400, 20261218);
    const results: (Scrubbed | undefined)[] = [];
    texts.forEach((text, i) => {
      scrubInSlices(text, CORNERS[i % CORNERS.length], (scrubbed) => (results[i] = scrubbed));
    });
    // One step each so far: no run is done, and the rest run interleaved on the timer.
    expect(results.filter(Boolean)).toHaveLength(0);
    vi.runAllTimers();
    texts.forEach((text, i) => {
      expect(results[i], text).toEqual(scrub(text, { corner: CORNERS[i % CORNERS.length] }));
    });
    // Not vacuous: the tellings gave the scrub something to take out of most of them.
    expect(results.filter((r) => r!.removed.length > 0).length).toBeGreaterThan(300);
  });

  it("runs its first slice at once and the rest later, each in its own task", () => {
    const done = vi.fn();
    scrubInSlices("Ana Lee turned left on Halsted at 7:30 pm", CORNERS[0], done);
    expect(done).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    vi.runOnlyPendingTimers();
    expect(done).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("finishes in one slice when the clock allows it", () => {
    vi.mocked(performance.now).mockImplementation(() => 0);
    const done = vi.fn();
    scrubInSlices("Ana Lee turned left on Halsted at 7:30 pm", CORNERS[0], done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops when cancelled, and never calls back", () => {
    const done = vi.fn();
    const cancel = scrubInSlices("Ana Lee turned left on Halsted at 7:30 pm", CORNERS[0], done);
    vi.runOnlyPendingTimers();
    cancel();
    vi.runAllTimers();
    expect(done).not.toHaveBeenCalled();
  });
});

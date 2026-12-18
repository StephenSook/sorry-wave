import { afterEach, describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { scrubSteps } from "../../convex/parse/scrub";
import { SCRUB_WARM_MARK } from "../motion/probe";
import { WARM_STEP_MS, warmScrub } from "./warmScrub";

// Counts the steps the warm-up runs, through the real scrub.
let stepsRun = 0;
vi.mock("../../convex/parse/scrub", async (load) => {
  const real = await load<typeof import("../../convex/parse/scrub")>();
  return {
    ...real,
    scrubSteps: vi.fn((...args: Parameters<typeof real.scrubSteps>) => {
      const steps = real.scrubSteps(...args);
      return {
        next: () => {
          stepsRun++;
          return steps.next();
        },
      };
    }),
  };
});

const CORNER = Object.values(CORNER_LEXICONS)[0];
/** Calls to next() in one scrub, the last one returning the result. Any words give the same. */
const STEPS_PER_RUN = (() => {
  let count = 0;
  const steps = scrubSteps("On Monday at 7:30 pm Ana Lee in KJH 4821 called 555-0142.", {
    corner: CORNER,
  });
  while (!steps.next().done) count++;
  stepsRun = 0;
  vi.mocked(scrubSteps).mockClear();
  return count + 1;
})();

type Slot = { id: number; run: (deadline: IdleDeadline) => void };

function idleSlots() {
  const waiting: Slot[] = [];
  const cancelled: number[] = [];
  let next = 1;
  vi.stubGlobal("requestIdleCallback", (run: Slot["run"]) => {
    waiting.push({ id: next, run });
    return next++;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => cancelled.push(id));
  /** Runs the waiting callback with these many ms left at each check, then none. */
  const give = (...left: number[]) =>
    waiting
      .at(-1)!
      .run({ didTimeout: false, timeRemaining: () => left.shift() ?? 0 } as IdleDeadline);
  return { waiting, cancelled, give };
}

const marks = () => performance.getEntriesByName(SCRUB_WARM_MARK).length;

describe("warmScrub", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.mocked(scrubSteps).mockClear();
    performance.clearMarks(SCRUB_WARM_MARK);
    stepsRun = 0;
  });

  it("runs one step for each check that finds enough idle time, and asks again for the rest", () => {
    const { waiting, give } = idleSlots();
    warmScrub(CORNER);
    expect(stepsRun).toBe(0);
    give(WARM_STEP_MS, 20, WARM_STEP_MS - 1, 50);
    // The third check found too little time: two steps ran, and the next slot is asked for.
    expect(stepsRun).toBe(2);
    expect(waiting.map((w) => w.id)).toEqual([1, 2]);
  });

  it("waits through the short idle slots between animation frames", () => {
    const { waiting, give } = idleSlots();
    warmScrub(CORNER);
    give(WARM_STEP_MS - 1);
    give(3);
    expect(stepsRun).toBe(0);
    expect(waiting).toHaveLength(3);
  });

  it("scrubs the sample twice, then marks the page and asks for nothing more", () => {
    const { waiting, give } = idleSlots();
    warmScrub(CORNER);
    give(...Array<number>(STEPS_PER_RUN).fill(50));
    expect(scrubSteps).toHaveBeenCalledTimes(2);
    expect(marks()).toBe(0);
    const asked = waiting.length;
    give(...Array<number>(STEPS_PER_RUN).fill(50));
    expect(stepsRun).toBe(2 * STEPS_PER_RUN);
    expect(marks()).toBe(1);
    expect(waiting).toHaveLength(asked);
  });

  it("cancels the idle callback still waiting", () => {
    const { cancelled, give } = idleSlots();
    const cancel = warmScrub(CORNER);
    give(50, 50, 50);
    cancel();
    expect(cancelled).toEqual([2]);
    expect(stepsRun).toBe(3);
  });

  it("without idle callbacks, runs short slices on a timer until both runs are done", () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1));
    warmScrub(CORNER);
    expect(stepsRun).toBe(0);
    vi.advanceTimersByTime(50);
    expect(stepsRun).toBeGreaterThan(0);
    expect(stepsRun).toBeLessThan(2 * STEPS_PER_RUN);
    vi.runAllTimers();
    expect(stepsRun).toBe(2 * STEPS_PER_RUN);
    expect(marks()).toBe(1);
    vi.mocked(performance.now).mockRestore();
  });
});

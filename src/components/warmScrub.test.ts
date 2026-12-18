import { afterEach, describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { scrub } from "../../convex/parse/scrub";
import { SCRUB_WARM_MARK } from "../motion/probe";
import { WARM_IDLE_MS, warmScrub } from "./warmScrub";

vi.mock("../../convex/parse/scrub", async (load) => {
  const real = await load<typeof import("../../convex/parse/scrub")>();
  return { ...real, scrub: vi.fn(real.scrub) };
});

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
  const give = (ms: number) =>
    waiting.at(-1)!.run({ didTimeout: false, timeRemaining: () => ms } as IdleDeadline);
  return { waiting, cancelled, give };
}

describe("warmScrub", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(scrub).mockClear();
  });

  it("runs the scrub in two long idle slots, one after the other, and cancels the one waiting", () => {
    const { waiting, cancelled, give } = idleSlots();
    const cancel = warmScrub(Object.values(CORNER_LEXICONS)[0]);
    expect(waiting.map((w) => w.id)).toEqual([1]);
    give(50);
    expect(scrub).toHaveBeenCalledTimes(1);
    // The second run waits for its own idle slot, so no slot does both.
    expect(waiting.map((w) => w.id)).toEqual([1, 2]);
    cancel();
    expect(cancelled).toEqual([2]);
    expect(scrub).toHaveBeenCalledTimes(1);
  });

  it("marks the page once both runs are done, for the timing tests", () => {
    performance.clearMarks(SCRUB_WARM_MARK);
    const { give } = idleSlots();
    warmScrub(Object.values(CORNER_LEXICONS)[0]);
    give(50);
    expect(performance.getEntriesByName(SCRUB_WARM_MARK)).toHaveLength(0);
    give(50);
    expect(scrub).toHaveBeenCalledTimes(2);
    expect(performance.getEntriesByName(SCRUB_WARM_MARK)).toHaveLength(1);
  });

  it("waits through the short idle slots between animation frames", () => {
    const { waiting, cancelled, give } = idleSlots();
    const cancel = warmScrub(Object.values(CORNER_LEXICONS)[0]);
    give(WARM_IDLE_MS - 1);
    give(12);
    expect(scrub).not.toHaveBeenCalled();
    expect(waiting.map((w) => w.id)).toEqual([1, 2, 3]);
    give(WARM_IDLE_MS);
    expect(scrub).toHaveBeenCalledTimes(1);
    cancel();
    expect(cancelled).toEqual([4]);
  });
});

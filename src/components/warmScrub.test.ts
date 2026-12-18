import { describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { warmScrub } from "./warmScrub";

describe("warmScrub", () => {
  it("runs the scrub in two idle slots, one after the other, and cancels the one waiting", () => {
    const waiting: { id: number; run: () => void }[] = [];
    const cancelled: number[] = [];
    let next = 1;
    vi.stubGlobal("requestIdleCallback", (run: () => void) => {
      waiting.push({ id: next, run });
      return next++;
    });
    vi.stubGlobal("cancelIdleCallback", (id: number) => cancelled.push(id));
    try {
      const corner = Object.values(CORNER_LEXICONS)[0];
      const cancel = warmScrub(corner);
      expect(waiting.map((w) => w.id)).toEqual([1]);
      waiting[0].run();
      // The second run waits for its own idle slot, so no slot does both.
      expect(waiting.map((w) => w.id)).toEqual([1, 2]);
      cancel();
      expect(cancelled).toEqual([2]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

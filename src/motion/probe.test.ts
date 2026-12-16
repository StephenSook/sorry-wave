import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canvasFrame,
  CORE_READY,
  cornerProbe,
  markCoreReady,
  motionEnd,
  motionStart,
  resetProbe,
} from "./probe";

afterEach(() => {
  resetProbe();
  performance.clearMarks(CORE_READY);
  vi.restoreAllMocks();
});

describe("the window.__corner probe", () => {
  it("lists each motion with its start and end times on window.__corner.motion", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(100);
    const entry = motionStart("corner.draw");
    expect(window.__corner?.motion).toEqual([
      { name: "corner.draw", startedAt: 100, endedAt: null },
    ]);
    now.mockReturnValue(760);
    motionEnd(entry);
    expect(window.__corner?.motion).toEqual([
      { name: "corner.draw", startedAt: 100, endedAt: 760 },
    ]);
  });

  it("dates a motion from its own clock when it was already part way in at its first frame", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(100);
    // GSAP calls onStart on the first frame after the playhead moved, here 26 ms in.
    const entry = motionStart("records.drop", 26);
    expect(entry.startedAt).toBe(74);
  });

  it("keeps the first end time when a motion is ended twice", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(0);
    const entry = motionStart("records.drop");
    now.mockReturnValue(50);
    motionEnd(entry);
    now.mockReturnValue(90);
    motionEnd(entry);
    expect(entry.endedAt).toBe(50);
  });

  it("starts empty again after a reset, on the same window object", () => {
    motionStart("corner.draw");
    canvasFrame(3);
    const probe = cornerProbe();
    resetProbe();
    expect(window.__corner).toBe(probe);
    expect(probe.motion).toEqual([]);
    expect(probe.canvas).toEqual({ frames: 0, maxMs: 0, totalMs: 0 });
  });

  it("counts canvas frames and keeps the slowest", () => {
    canvasFrame(2);
    canvasFrame(5);
    canvasFrame(1);
    expect(cornerProbe().canvas).toEqual({ frames: 3, maxMs: 5, totalMs: 8 });
  });

  it("marks bb:core-ready once per page", () => {
    expect(markCoreReady()).toBe(true);
    expect(markCoreReady()).toBe(false);
    expect(performance.getEntriesByName(CORE_READY, "mark")).toHaveLength(1);
  });
});

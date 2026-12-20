// The corner page's test probe. Tests and the live perf spec read it from the browser:
//
//   window.__corner.motion   every named motion that ran, with its start and end times
//                            (performance.now() milliseconds). endedAt stays null until it ends.
//   window.__corner.canvas   how many canvas frames the record layer drew, and the slowest one.
//   performance mark "bb:core-ready"   the first frame that shows the corner's roads.
//   performance marks "bb:arrow-land" and "bb:pile-lit"   a person's arrow landing, and the
//                            first frame after it that shows the pile lit (already lit when
//                            the match showed before Save).
//   performance mark "bb:scrub-warm"   the scrub's patterns are compiled (warmScrub).
//
// It holds timings only, never a record or anything a person said.

export interface MotionEntry {
  name: string;
  startedAt: number;
  endedAt: number | null;
}

export interface CanvasStats {
  frames: number;
  maxMs: number;
  totalMs: number;
}

export interface CornerProbe {
  motion: MotionEntry[];
  canvas: CanvasStats;
}

declare global {
  interface Window {
    __corner?: CornerProbe;
  }
}

export const CORE_READY = "bb:core-ready";

/** The page's probe, made on first use. */
export function cornerProbe(): CornerProbe {
  window.__corner ??= { motion: [], canvas: { frames: 0, maxMs: 0, totalMs: 0 } };
  return window.__corner;
}

/** Empties the probe, keeping the same object on window. */
export function resetProbe(): void {
  const probe = cornerProbe();
  probe.motion.length = 0;
  probe.canvas.frames = 0;
  probe.canvas.maxMs = 0;
  probe.canvas.totalMs = 0;
}

/**
 * Records that a named motion started, and returns its entry. GSAP calls onStart on the first
 * frame after the playhead moved, so pass how far in it already is (`elapsedMs`): the start is
 * dated on the motion's own clock, and a long first frame does not shorten the measured run.
 */
export function motionStart(name: string, elapsedMs = 0): MotionEntry {
  const entry: MotionEntry = { name, startedAt: performance.now() - elapsedMs, endedAt: null };
  cornerProbe().motion.push(entry);
  return entry;
}

/** Records that a motion ended now. A second call keeps the first end time. */
export function motionEnd(entry: MotionEntry): void {
  if (entry.endedAt === null) entry.endedAt = performance.now();
}

/** Takes out a motion that was stopped before it ended, so the list holds only real runs. */
export function motionDrop(entry: MotionEntry): void {
  const list = cornerProbe().motion;
  const at = list.indexOf(entry);
  if (at !== -1) list.splice(at, 1);
}

/** Counts one canvas frame that took `ms` milliseconds to draw. */
export function canvasFrame(ms: number): void {
  const stats = cornerProbe().canvas;
  stats.frames += 1;
  stats.totalMs += ms;
  if (ms > stats.maxMs) stats.maxMs = ms;
}

/** Sets the bb:core-ready mark if this page has none yet. True when it set it. */
export function markCoreReady(): boolean {
  if (performance.getEntriesByName(CORE_READY, "mark").length > 0) return false;
  performance.mark(CORE_READY);
  return true;
}

/** Set once the idle warm-up has run the scrub twice, so its patterns are compiled. */
export const SCRUB_WARM_MARK = "bb:scrub-warm";

/** Set when a person's arrow lands. */
export const ARROW_LAND_MARK = "bb:arrow-land";
/** Set on the first frame after a land that shows the pile lit. */
export const PILE_LIT_MARK = "bb:pile-lit";

/**
 * Ends the last land's turn: a later lit frame (an arrow waiting for Save) does not complete
 * it. A land that lit nothing, as at a corner whose records carry no movement, leaves no lit
 * mark behind it, so the next lit pile would otherwise mark it.
 */
export function clearLand(): void {
  performance.clearMarks(ARROW_LAND_MARK);
  performance.clearMarks(PILE_LIT_MARK);
}

/** Marks a land, clearing the marks of any earlier one. */
export function markLand(): void {
  performance.clearMarks(ARROW_LAND_MARK);
  performance.clearMarks(PILE_LIT_MARK);
  performance.mark(ARROW_LAND_MARK);
}

/** Marks the first lit pile frame after the newest land. True when it set the mark. */
export function markLit(): boolean {
  if (performance.getEntriesByName(ARROW_LAND_MARK, "mark").length === 0) return false;
  if (performance.getEntriesByName(PILE_LIT_MARK, "mark").length > 0) return false;
  performance.mark(PILE_LIT_MARK);
  window.dispatchEvent(new Event(PILE_LIT_MARK));
  return true;
}

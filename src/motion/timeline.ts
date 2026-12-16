import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { motionDrop, motionEnd, motionStart, type MotionEntry } from "./probe";

gsap.registerPlugin(DrawSVGPlugin);

// The corner page's two intro motions, as numbers and pure functions. The components run them
// with GSAP; the tests check these numbers against the page.
//
// M1 corner.draw    each road draws along its length, 600 ms, power2.out, 60 ms apart.
// M2 records.drop   each record grows from 0.6 to full size and fades in, 200 ms, power3.out,
//                   min(15 ms, 900 ms / n) apart, so the whole stagger never passes 900 ms.
//                   It starts when M1 is 70% done (or when the records arrive, if later).
// Reduced motion: each end state fades in over 150 ms instead.

export const CORNER_DRAW = {
  name: "corner.draw",
  durationMs: 600,
  staggerMs: 60,
  ease: "power2.out",
} as const;

export const RECORDS_DROP = {
  name: "records.drop",
  durationMs: 200,
  ease: "power3.out",
  fromScale: 0.6,
  startAtFraction: 0.7,
  maxStaggerMs: 15,
  staggerCapMs: 900,
} as const;

export const REDUCED_FADE_MS = 150;

/** Length of corner.draw for this many roads, first road's start to last road's end. */
export function cornerDrawMs(roads: number): number {
  if (roads <= 0) return 0;
  return CORNER_DRAW.durationMs + (roads - 1) * CORNER_DRAW.staggerMs;
}

/** Time between one record's drop and the next. */
export function dropStaggerMs(records: number): number {
  if (records <= 0) return RECORDS_DROP.maxStaggerMs;
  return Math.min(RECORDS_DROP.maxStaggerMs, RECORDS_DROP.staggerCapMs / records);
}

/** Length of records.drop for this many records, first record's start to last record's end. */
export function recordsDropMs(records: number): number {
  if (records <= 0) return 0;
  return RECORDS_DROP.durationMs + (records - 1) * dropStaggerMs(records);
}

/** power3.out: fast at first, slowing to a stop. */
function power3Out(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * How record `index` of `count` looks `elapsedMs` after records.drop started: its scale
 * (0.6 to 1) and opacity (0 to 1).
 */
export function dropAt(
  elapsedMs: number,
  index: number,
  count: number,
): { scale: number; alpha: number } {
  const local = (elapsedMs - index * dropStaggerMs(count)) / RECORDS_DROP.durationMs;
  if (local <= 0) return { scale: RECORDS_DROP.fromScale, alpha: 0 };
  if (local >= 1) return { scale: 1, alpha: 1 };
  const eased = power3Out(local);
  return { scale: RECORDS_DROP.fromScale + (1 - RECORDS_DROP.fromScale) * eased, alpha: eased };
}

/** Opacity of a reduced-motion fade `elapsedMs` after it started. */
export function fadeAt(elapsedMs: number): number {
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= REDUCED_FADE_MS) return 1;
  return elapsedMs / REDUCED_FADE_MS;
}

// Running the motions. GSAP with DrawSVG moves the SVG roads; records.drop only moves a clock
// and the record layer draws each frame from it.

/** What the record layer can draw: one moment of records.drop, a fade, or the end state. */
export interface RecordPainter {
  drop(elapsedMs: number): void;
  fade(alpha: number): void;
  settle(): void;
}

export interface Running {
  /** Stops the motion. A motion stopped before its end leaves no entry in the probe. */
  kill(): void;
  /** Jumps the motion to its end state now, as if it had run to the end. */
  finish(): void;
}

function forget(entry: MotionEntry | null): void {
  if (entry !== null && entry.endedAt === null) motionDrop(entry);
}

/**
 * Plays corner.draw on the stage's roads ([data-road] and the matching [data-kerb]), fading in
 * [data-decor]. In reduced motion, fades [data-fade] in over 150 ms instead. Returns when
 * records.drop may start, in performance.now() milliseconds.
 */
export function playCornerDraw(
  stage: Element,
  mode: "full" | "reduce",
): Running & { dropDelayMs(): number } {
  const roads = [...stage.querySelectorAll<SVGPathElement>("[data-road]")];
  const kerbs = roads.map((road) =>
    stage.querySelector<SVGPathElement>(`[data-kerb="${road.dataset.road}"]`),
  );
  const paths = [...roads, ...kerbs].filter((p): p is SVGPathElement => p !== null);
  let entry: MotionEntry | null = null;
  let tl: gsap.core.Timeline | null = null;
  const ctx = gsap.context(() => {
    const timeline = gsap.timeline({
      onStart: () => {
        entry = motionStart(CORNER_DRAW.name, (tl?.time() ?? 0) * 1000);
      },
      onComplete: () => {
        if (mode === "full") gsap.set(paths, { clearProps: "strokeDasharray,strokeDashoffset" });
        if (entry !== null) motionEnd(entry);
      },
    });
    tl = timeline;
    if (mode === "reduce") {
      timeline.fromTo(
        stage.querySelectorAll("[data-fade]"),
        { opacity: 0 },
        { opacity: 1, duration: REDUCED_FADE_MS / 1000, ease: "none" },
      );
      return;
    }
    gsap.set(paths, { opacity: 0 });
    roads.forEach((road, i) => {
      const pair = [road, kerbs[i]].filter((p) => p !== null);
      const at = (i * CORNER_DRAW.staggerMs) / 1000;
      timeline.set(pair, { opacity: 1 }, at);
      timeline.fromTo(
        pair,
        { drawSVG: "0%" },
        { drawSVG: "100%", duration: CORNER_DRAW.durationMs / 1000, ease: CORNER_DRAW.ease },
        at,
      );
    });
    const total = cornerDrawMs(roads.length) / 1000;
    timeline.fromTo(
      stage.querySelectorAll("[data-decor]"),
      { opacity: 0 },
      { opacity: 1, duration: Math.min(0.4, total), ease: "power1.out" },
      0,
    );
  });
  const drawMs = mode === "reduce" ? 0 : cornerDrawMs(roads.length);
  return {
    // Read off the draw's own clock, so a stalled frame delays the drop as much as the draw.
    dropDelayMs: () => {
      const at = RECORDS_DROP.startAtFraction * drawMs;
      return Math.max(0, at - (tl === null ? at : tl.time() * 1000));
    },
    kill: () => {
      forget(entry);
      ctx.revert();
    },
    finish: () => {
      tl?.progress(1);
    },
  };
}

/**
 * Plays records.drop for `count` records after `delayMs`, drawing each frame with `paint`. In
 * reduced motion, fades every record in over 150 ms instead. Ends with paint.settle().
 */
export function playRecordsDrop(
  count: number,
  mode: "full" | "reduce",
  delayMs: number,
  paint: RecordPainter,
): Running {
  const clock = { t: 0 };
  const total = mode === "reduce" ? REDUCED_FADE_MS : recordsDropMs(count);
  let entry: MotionEntry | null = null;
  const tween = gsap.to(clock, {
    t: total,
    duration: total / 1000,
    delay: Math.max(0, delayMs) / 1000,
    ease: "none",
    onStart: () => {
      entry = motionStart(RECORDS_DROP.name, tween.time() * 1000);
    },
    onUpdate: () => {
      if (mode === "reduce") paint.fade(fadeAt(clock.t));
      else paint.drop(clock.t);
    },
    onComplete: () => {
      paint.settle();
      if (entry !== null) motionEnd(entry);
    },
  });
  return {
    kill: () => {
      tween.kill();
      forget(entry);
    },
    finish: () => {
      tween.progress(1);
    },
  };
}

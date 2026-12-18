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

// The loop's three motions, when a person's account moves and lands on the corner.
//
// M3 arrow.follow   the arrow moves to where each new reading of the words puts it, 180 ms,
//                   power2.out; a newer reading takes over a running one (overwrite "auto").
// M4 arrow.land     the arrow settles, 280 ms, expo.out, with a ring at its tip that grows
//                   from 1 to 2 times its size and fades from 0.8 to 0 over 600 ms.
// M5 pile.light     opacity only: records that moved the same way go to 1.0 with a 0.18 glow,
//                   the rest to 0.08, each approaching its end as 1 - e^(-t / 70 ms). The first
//                   changed frame comes at most 100 ms after the land. The record layer draws
//                   the matches solid, with an accent ring that goes round on the same progress
//                   (in reduced motion it fades in whole).
// Reduced motion: the arrow jumps instead of following, lands with a 150 ms fade and no ring,
// and the pile lights with a 150 ms linear fade.

export const ARROW_FOLLOW = {
  name: "arrow.follow",
  durationMs: 180,
  ease: "power2.out",
  overwrite: "auto",
} as const;

export const ARROW_LAND = {
  name: "arrow.land",
  durationMs: 280,
  ease: "expo.out",
  ring: { fromScale: 1, toScale: 2, fromAlpha: 0.8, toAlpha: 0, durationMs: 600 },
} as const;

export const PILE_LIGHT = {
  name: "pile.light",
  matchAlpha: 1,
  glowAlpha: 0.18,
  restAlpha: 0.08,
  tauMs: 70,
  firstFrameMaxMs: 100,
} as const;

/** The opacity of a settled record mark. pile.light starts from it. */
export const RING_ALPHA = 0.8;

/** How long pile.light runs: five time constants (99.3% of the way), or the reduced fade. */
export function pileLightMs(mode: "full" | "reduce"): number {
  return mode === "reduce" ? REDUCED_FADE_MS : 5 * PILE_LIGHT.tauMs;
}

export interface LightFrame {
  /** Opacity of a mark that moved the same way. */
  match: number;
  /** Opacity of every other mark. */
  rest: number;
  /** Opacity of the glow drawn over a matching mark. */
  glow: number;
}

/** How the pile looks `elapsedMs` after pile.light started. */
export function lightAt(elapsedMs: number, mode: "full" | "reduce"): LightFrame {
  const end = {
    match: PILE_LIGHT.matchAlpha,
    rest: PILE_LIGHT.restAlpha,
    glow: PILE_LIGHT.glowAlpha,
  };
  if (elapsedMs <= 0) return { match: RING_ALPHA, rest: RING_ALPHA, glow: 0 };
  if (elapsedMs >= pileLightMs(mode)) return end;
  const k =
    mode === "reduce" ? elapsedMs / REDUCED_FADE_MS : 1 - Math.exp(-elapsedMs / PILE_LIGHT.tauMs);
  return {
    match: RING_ALPHA + (end.match - RING_ALPHA) * k,
    rest: RING_ALPHA + (end.rest - RING_ALPHA) * k,
    glow: end.glow * k,
  };
}

/**
 * The arrow part way from one path to another, as x, y pairs. With no path before it, the
 * arrow grows out of its own first point.
 */
export function lerpArc(
  from: readonly number[] | null,
  to: readonly number[],
  t: number,
): number[] {
  const start = from !== null && from.length === to.length ? from : to.map((_, i) => to[i % 2]);
  return to.map((end, i) => start[i] + (end - start[i]) * t);
}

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

/**
 * M3 arrow.follow: moves `proxy.t` from 0 to 1 and calls `update` each frame. A newer call on
 * the same proxy takes over a running one. In reduced motion it jumps to the end at once.
 */
export function playArrowFollow(
  proxy: { t: number },
  mode: "full" | "reduce",
  update: (t: number) => void,
): Running {
  if (mode === "reduce") {
    gsap.killTweensOf(proxy);
    proxy.t = 1;
    update(1);
    return { kill: () => {}, finish: () => {} };
  }
  let entry: MotionEntry | null = null;
  const tween = gsap.fromTo(
    proxy,
    { t: 0 },
    {
      t: 1,
      duration: ARROW_FOLLOW.durationMs / 1000,
      ease: ARROW_FOLLOW.ease,
      overwrite: ARROW_FOLLOW.overwrite,
      onStart: () => {
        entry = motionStart(ARROW_FOLLOW.name, tween.time() * 1000);
      },
      onUpdate: () => update(proxy.t),
      onInterrupt: () => forget(entry),
      onComplete: () => {
        if (entry !== null) motionEnd(entry);
      },
    },
  );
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

/**
 * M4 arrow.land on the arrow, with the ring pulse at its tip. In reduced motion the arrow
 * fades in over 150 ms and the ring stays hidden.
 */
export function playArrowLand(
  arrow: Element,
  ring: Element | null,
  mode: "full" | "reduce",
): Running {
  let tl: gsap.core.Timeline | null = null;
  const landMs = mode === "reduce" ? REDUCED_FADE_MS : ARROW_LAND.durationMs;
  // The land's first state renders at once (fromTo), so it starts now, not on the next tick.
  const entry: MotionEntry = motionStart(ARROW_LAND.name);
  const ctx = gsap.context(() => {
    const timeline = gsap.timeline();
    tl = timeline;
    if (mode === "reduce") {
      timeline.fromTo(arrow, { opacity: 0 }, { opacity: 1, duration: landMs / 1000, ease: "none" });
      if (ring) timeline.set(ring, { opacity: 0 }, 0);
    } else {
      timeline.fromTo(
        arrow,
        { opacity: 0.55 },
        { opacity: 1, duration: landMs / 1000, ease: ARROW_LAND.ease },
      );
      if (ring) {
        const r = ARROW_LAND.ring;
        timeline.fromTo(
          ring,
          { scale: r.fromScale, opacity: r.fromAlpha, transformOrigin: "50% 50%" },
          {
            scale: r.toScale,
            opacity: r.toAlpha,
            duration: r.durationMs / 1000,
            ease: "power1.out",
          },
          0,
        );
      }
    }
    timeline.call(() => motionEnd(entry), [], landMs / 1000);
  });
  return {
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
 * M5 pile.light: calls `paint` each frame with how the pile looks, ending on its end state.
 * In reduced motion the same change runs as a 150 ms linear fade.
 */
export function playPileLight(
  mode: "full" | "reduce",
  paint: (frame: LightFrame) => void,
): Running {
  const clock = { t: 0 };
  const total = pileLightMs(mode);
  let entry: MotionEntry | null = null;
  const tween = gsap.to(clock, {
    t: total,
    duration: total / 1000,
    ease: "none",
    onStart: () => {
      entry = motionStart(PILE_LIGHT.name, tween.time() * 1000);
    },
    onUpdate: () => paint(lightAt(clock.t, mode)),
    onComplete: () => {
      paint(lightAt(total, mode));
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

import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  groupSpots,
  MARK_LINE_PX,
  MARK_RADIUS_PX,
  spotCountLabels,
  spotMergeM,
  VIEW_HALF_M,
  viewPercent,
  type LegLabel,
  type Pt,
  type Spot,
  type SpotCountLabel,
} from "../corner/geometry";
import { canvasFrame, markLit } from "../motion/probe";
import {
  dropAt,
  PILE_LIGHT,
  RING_ALPHA,
  type LightFrame,
  type RecordPainter,
} from "../motion/timeline";
import { spotsLabel } from "./count";

const MAX_DPR = 2;
/** The glow over a lit mark is this many times as wide as its ring. */
const GLOW_WIDTH = 3;
/** --color-accent, the colour kept for a person's story, for the ring around each match. */
const ACCENT = "#ffd21f";
const NO_STREETS: readonly LegLabel[] = [];

/** The record layer's handle: the painter, plus how many marks the drop animates. */
export interface RecordLayerHandle extends RecordPainter {
  marks(): number;
  /** One frame of pile.light: records that moved the same way lit, the rest dimmed. */
  light(frame: LightFrame): void;
}

type Frame =
  | { kind: "blank" }
  | { kind: "drop"; elapsedMs: number }
  | { kind: "fade"; alpha: number }
  | { kind: "settled" }
  | { kind: "lit"; frame: LightFrame };

/** The spots of the records that moved the same way, and of the rest. */
interface LitSpots {
  match: Spot[];
  rest: Spot[];
}

/** A circle round a spot, from the top, `sweep` of the way round (1 is the whole circle). */
function circle(
  g: CanvasRenderingContext2D,
  spot: Spot,
  scale: number,
  radius: number,
  sweep = 1,
): void {
  const top = -Math.PI / 2;
  g.beginPath();
  g.arc(
    (spot.x + VIEW_HALF_M) * scale,
    (VIEW_HALF_M - spot.y) * scale,
    radius,
    top,
    top + 2 * Math.PI * sweep,
  );
}

function ring(g: CanvasRenderingContext2D, spot: Spot, scale: number, radius: number): void {
  circle(g, spot, scale, radius);
  g.stroke();
}

/**
 * Draws a pile.light frame: the rest dimmed, each match filled solid (so it differs from the
 * hollow rest by shape, not by brightness alone), the glow added over the matches, then one
 * accent ring on each match's own edge, so it takes no room a mark does not already take. The
 * fill and the ring follow the light's own progress, so they add no motion and nothing shows
 * before the light starts: the fill fades in, and the ring goes round (in reduced motion it
 * fades in whole instead).
 */
function renderLit(
  g: CanvasRenderingContext2D,
  frame: LightFrame,
  lit: LitSpots,
  scale: number,
  dpr: number,
): void {
  const radius = MARK_RADIUS_PX * dpr;
  g.globalAlpha = frame.rest;
  for (const spot of lit.rest) ring(g, spot, scale, radius);
  g.globalAlpha = frame.match;
  for (const spot of lit.match) ring(g, spot, scale, radius);
  if (frame.glow <= 0) return;
  const drawn = Math.min(1, frame.glow / PILE_LIGHT.glowAlpha);
  g.globalAlpha = frame.match * drawn;
  g.fillStyle = "#ffffff";
  for (const spot of lit.match) {
    circle(g, spot, scale, radius);
    g.fill();
  }
  g.globalCompositeOperation = "lighter";
  g.globalAlpha = frame.glow;
  g.lineWidth = MARK_LINE_PX * dpr * GLOW_WIDTH;
  for (const spot of lit.match) ring(g, spot, scale, radius);
  const reduce = document.documentElement.dataset.motion === "reduce";
  g.globalCompositeOperation = "source-over";
  g.globalAlpha = reduce ? drawn : 1;
  g.strokeStyle = ACCENT;
  g.lineWidth = MARK_LINE_PX * dpr;
  for (const spot of lit.match) {
    circle(g, spot, scale, radius, reduce ? 1 : drawn);
    g.stroke();
  }
}

/** Draws one frame of the record layer: one ring per spot. */
function render(
  canvas: HTMLCanvasElement | null,
  next: Frame,
  list: Spot[],
  lit: LitSpots | null = null,
): void {
  const g = canvas?.getContext("2d");
  if (!canvas || !g) return;
  const started = performance.now();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "source-over";
  g.globalAlpha = 1;
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (next.kind === "blank" || list.length === 0 || canvas.width === 0) return;
  const scale = canvas.width / (2 * VIEW_HALF_M);
  const dpr = canvas.width / Math.max(1, canvas.clientWidth);
  g.strokeStyle = "#ffffff";
  g.lineWidth = MARK_LINE_PX * dpr;
  if (next.kind === "lit" && lit !== null) {
    renderLit(g, next.frame, lit, scale, dpr);
    canvasFrame(performance.now() - started);
    if (next.frame.rest < RING_ALPHA - 0.01) markLit();
    return;
  }
  for (let i = 0; i < list.length; i++) {
    let size = 1;
    let alpha = 1;
    if (next.kind === "drop") {
      const at = dropAt(next.elapsedMs, i, list.length);
      size = at.scale;
      alpha = at.alpha;
    } else if (next.kind === "fade") {
      alpha = next.alpha;
    }
    if (alpha <= 0) continue;
    g.globalAlpha = alpha * RING_ALPHA;
    ring(g, list[i], scale, MARK_RADIUS_PX * dpr * size);
  }
  canvasFrame(performance.now() - started);
}

/**
 * Every crash on file, on a 2D canvas over the roads, each where the record places it. Records
 * whose marks would overlap at the drawing's size share one mark, a spot, and a spot holding 2
 * or more shows its count beside it, so a pile of hundreds never reads as one crash. Each count
 * takes the place spotCountLabels gives it, clear of every mark, every other count and every
 * street name in `streets`, at the size that rule measured. A small count with no clear place
 * stays in the page, hidden, and still counts in the drawing's text alternative. Marks sit on
 * positions the records give and are never spread out. Georgia records are the same marks: dots
 * only, never a direction.
 *
 * `matching` says, record by record, which moved the same way as a person's landed arrow:
 * light() then draws those lit and the rest dimmed (pile.light), each set in its own spots.
 * `asOf` dates the count in the drawing's text alternative (freshness.ts countAsOf).
 */
export function RecordLayer({
  points,
  matching,
  streets = NO_STREETS,
  asOf,
  ref,
}: {
  points: Pt[];
  matching?: readonly boolean[] | null;
  streets?: readonly LegLabel[];
  asOf?: string;
  ref?: Ref<RecordLayerHandle>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frame = useRef<Frame>({ kind: "blank" });
  /** The drawing's CSS width, for how close marks may sit before they share a spot. */
  const [widthPx, setWidthPx] = useState(0);
  const spots = useMemo(() => groupSpots(points, spotMergeM(widthPx)), [points, widthPx]);
  const spotsRef = useRef(spots);
  const lit = useMemo<LitSpots | null>(() => {
    if (!matching || matching.length !== points.length) return null;
    const mergeM = spotMergeM(widthPx);
    return {
      match: groupSpots(
        points.filter((_, i) => matching[i]),
        mergeM,
      ),
      rest: groupSpots(
        points.filter((_, i) => !matching[i]),
        mergeM,
      ),
    };
  }, [points, matching, widthPx]);
  const litRef = useRef(lit);
  const allLabels = useMemo(
    () => spotCountLabels(spots, widthPx, streets),
    [spots, widthPx, streets],
  );
  // Lit, only the lit spots carry counts. The dimmed marks are still marks a count keeps
  // clear of, so they go in with a count of 1, which gives them no label of their own.
  const litLabels = useMemo(
    () =>
      lit
        ? spotCountLabels(
            [...lit.match, ...lit.rest.map((s) => ({ ...s, count: 1 }))],
            widthPx,
            streets,
          ).slice(0, lit.match.length)
        : [],
    [lit, widthPx, streets],
  );
  const litCount = matching?.filter(Boolean).length ?? 0;
  /** Counts show once the marks have settled, not while they drop; lit, only the lit ones. */
  const [counted, setCounted] = useState<"none" | "all" | "lit">("none");
  const countedRef = useRef<"none" | "all" | "lit">("none");

  const paint = (next: Frame) => {
    frame.current = next;
    render(canvasRef.current, next, spotsRef.current, litRef.current);
    const shown = next.kind === "settled" ? "all" : next.kind === "lit" ? "lit" : "none";
    if (shown !== countedRef.current) {
      countedRef.current = shown;
      setCounted(shown);
    }
  };

  useImperativeHandle(ref, () => ({
    drop: (elapsedMs) => paint({ kind: "drop", elapsedMs }),
    fade: (alpha) => paint({ kind: "fade", alpha }),
    settle: () => paint({ kind: "settled" }),
    light: (frame) => paint({ kind: "lit", frame }),
    marks: () => spotsRef.current.length,
  }));

  // New records (a live update) redraw at the current moment. No records clears the canvas at
  // once, whatever the moment: a motion that stops part way must not leave its marks behind.
  useLayoutEffect(() => {
    spotsRef.current = spots;
    litRef.current = lit;
    const kind = frame.current.kind;
    if (spots.length === 0 || kind === "settled" || kind === "lit") {
      render(canvasRef.current, frame.current, spots, lit);
    }
  }, [spots, lit]);

  // The canvas matches its box in device pixels (at most 2x), and redraws when the box changes
  // or the screen density does (a window moved to another display keeps its CSS size).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      const width = Math.round(canvas.clientWidth * dpr);
      const height = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        render(canvas, frame.current, spotsRef.current, litRef.current);
      }
    };
    let density: MediaQueryList | null = null;
    function watchDensity() {
      density?.removeEventListener("change", densityChanged);
      density =
        typeof window.matchMedia === "function"
          ? window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
          : null;
      density?.addEventListener("change", densityChanged);
    }
    function densityChanged() {
      fit();
      watchDensity();
    }
    fit();
    watchDensity();
    const observer = new ResizeObserver(() => {
      fit();
      setWidthPx(canvas.clientWidth);
    });
    // The device-pixel box also changes with the density; where a browser lacks it, the
    // resolution query above covers the move.
    try {
      observer.observe(canvas, { box: "device-pixel-content-box" });
    } catch {
      observer.observe(canvas);
    }
    return () => {
      observer.disconnect();
      density?.removeEventListener("change", densityChanged);
    };
  }, []);

  const n = points.length;
  const labelled: [Spot, SpotCountLabel | null][] =
    counted === "lit" && lit
      ? lit.match.map((s, i) => [s, litLabels[i] ?? null])
      : counted === "all"
        ? spots.map((s, i) => [s, allLabels[i] ?? null])
        : [];
  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="record-layer"
        data-records={n}
        data-spots={spots.length}
        data-marks="dots"
        {...(counted === "lit" ? { "data-lit": litCount } : {})}
        className="pointer-events-none absolute inset-0 size-full"
        {...(n > 0
          ? {
              role: "img",
              // Lit, the matches and the rest are grouped apart, so the marks are those drawn.
              "aria-label": spotsLabel(
                n,
                (counted === "lit" && lit ? [...lit.match, ...lit.rest] : spots).map(
                  (s) => s.count,
                ),
                asOf,
              ),
            }
          : { "aria-hidden": true })}
      />
      {labelled.length > 0 && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {labelled.map(([s, label]) => {
            if (label === null) return null;
            const at = viewPercent(s.x, s.y);
            const place = label.place === "hidden" ? null : label.place;
            return (
              <span
                key={`${s.x},${s.y}`}
                data-spot-count={s.count}
                hidden={place === null}
                className="absolute bg-bg/80 text-center font-sans text-ink tabular-nums whitespace-nowrap"
                style={{
                  fontSize: `${label.fontPx}px`,
                  width: `${label.w}px`,
                  height: `${label.h}px`,
                  lineHeight: `${label.h}px`,
                  left: `${at.left}%`,
                  top: `${at.top}%`,
                  ...(place && { transform: `translate(${place.dx}px, ${place.dy}px)` }),
                }}
              >
                {s.count}
              </span>
            );
          })}
        </div>
      )}
    </>
  );
}

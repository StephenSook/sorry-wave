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
  spotMergeM,
  VIEW_HALF_M,
  viewPercent,
  type Pt,
  type Spot,
} from "../corner/geometry";
import { canvasFrame, markLit } from "../motion/probe";
import { dropAt, RING_ALPHA, type LightFrame, type RecordPainter } from "../motion/timeline";
import { spotsLabel } from "./count";

const MAX_DPR = 2;
/** The glow over a lit mark is this many times as wide as its ring. */
const GLOW_WIDTH = 3;
/** Spot counts sit a little smaller than the street names. */
const COUNT_FONT_SIZE = "clamp(9px, 2.5cqi, 12px)";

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

function ring(g: CanvasRenderingContext2D, spot: Spot, scale: number, radius: number): void {
  g.beginPath();
  g.arc((spot.x + VIEW_HALF_M) * scale, (VIEW_HALF_M - spot.y) * scale, radius, 0, 2 * Math.PI);
  g.stroke();
}

/** Draws a pile.light frame: dimmed rest, lit matches, then the glow added over the matches. */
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
  g.globalCompositeOperation = "lighter";
  g.globalAlpha = frame.glow;
  g.lineWidth = MARK_LINE_PX * dpr * GLOW_WIDTH;
  for (const spot of lit.match) ring(g, spot, scale, radius);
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
 * or more shows its count beside it, so a pile of hundreds never reads as one crash. Marks sit
 * on positions the records give and are never spread out. Georgia records are the same marks:
 * dots only, never a direction.
 *
 * `matching` says, record by record, which moved the same way as a person's landed arrow:
 * light() then draws those lit and the rest dimmed (pile.light), each set in its own spots.
 */
export function RecordLayer({
  points,
  matching,
  ref,
}: {
  points: Pt[];
  matching?: readonly boolean[] | null;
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
  const labelled = counted === "lit" ? (lit?.match ?? []) : counted === "all" ? spots : [];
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
              "aria-label": spotsLabel(
                n,
                spots.map((s) => s.count),
              ),
            }
          : { "aria-hidden": true })}
      />
      {labelled.length > 0 && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {labelled
            .filter((s) => s.count > 1)
            .map((s) => {
              const at = viewPercent(s.x, s.y);
              return (
                <span
                  key={`${s.x},${s.y}`}
                  data-spot-count={s.count}
                  className="absolute bg-bg/80 px-[0.3em] leading-[1.3] font-sans text-ink tabular-nums whitespace-nowrap"
                  style={{
                    fontSize: COUNT_FONT_SIZE,
                    left: `${at.left}%`,
                    top: `${at.top}%`,
                    transform: `translate(${MARK_RADIUS_PX + 2}px, -110%)`,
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

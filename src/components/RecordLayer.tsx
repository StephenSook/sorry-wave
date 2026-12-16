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
} from "../corner/geometry";
import { canvasFrame } from "../motion/probe";
import { dropAt, type RecordPainter } from "../motion/timeline";
import { spotsLabel } from "./count";

const RING_ALPHA = 0.8;
const MAX_DPR = 2;
const NO_STREETS: readonly LegLabel[] = [];

/** The record layer's handle: the painter, plus how many marks the drop animates. */
export interface RecordLayerHandle extends RecordPainter {
  marks(): number;
}

type Frame =
  | { kind: "blank" }
  | { kind: "drop"; elapsedMs: number }
  | { kind: "fade"; alpha: number }
  | { kind: "settled" };

/** Draws one frame of the record layer: one ring per spot. */
function render(canvas: HTMLCanvasElement | null, next: Frame, list: Spot[]): void {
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
  for (let i = 0; i < list.length; i++) {
    let ring = 1;
    let alpha = 1;
    if (next.kind === "drop") {
      const at = dropAt(next.elapsedMs, i, list.length);
      ring = at.scale;
      alpha = at.alpha;
    } else if (next.kind === "fade") {
      alpha = next.alpha;
    }
    if (alpha <= 0) continue;
    const { x, y } = list[i];
    g.globalAlpha = alpha * RING_ALPHA;
    g.beginPath();
    g.arc(
      (x + VIEW_HALF_M) * scale,
      (VIEW_HALF_M - y) * scale,
      MARK_RADIUS_PX * dpr * ring,
      0,
      2 * Math.PI,
    );
    g.stroke();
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
 */
export function RecordLayer({
  points,
  streets = NO_STREETS,
  ref,
}: {
  points: Pt[];
  streets?: readonly LegLabel[];
  ref?: Ref<RecordLayerHandle>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frame = useRef<Frame>({ kind: "blank" });
  /** The drawing's CSS width, for how close marks may sit before they share a spot. */
  const [widthPx, setWidthPx] = useState(0);
  const spots = useMemo(() => groupSpots(points, spotMergeM(widthPx)), [points, widthPx]);
  const labels = useMemo(() => spotCountLabels(spots, widthPx, streets), [spots, widthPx, streets]);
  const spotsRef = useRef(spots);
  /** Counts show once the marks have settled, not while they drop. */
  const [counted, setCounted] = useState(false);
  const countedRef = useRef(false);

  const paint = (next: Frame) => {
    frame.current = next;
    render(canvasRef.current, next, spotsRef.current);
    const settled = next.kind === "settled";
    if (settled !== countedRef.current) {
      countedRef.current = settled;
      setCounted(settled);
    }
  };

  useImperativeHandle(ref, () => ({
    drop: (elapsedMs) => paint({ kind: "drop", elapsedMs }),
    fade: (alpha) => paint({ kind: "fade", alpha }),
    settle: () => paint({ kind: "settled" }),
    marks: () => spotsRef.current.length,
  }));

  // New records (a live update) redraw at the current moment. No records clears the canvas at
  // once, whatever the moment: a motion that stops part way must not leave its marks behind.
  useLayoutEffect(() => {
    spotsRef.current = spots;
    if (spots.length === 0 || frame.current.kind === "settled") {
      render(canvasRef.current, frame.current, spots);
    }
  }, [spots]);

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
        render(canvas, frame.current, spotsRef.current);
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
  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="record-layer"
        data-records={n}
        data-spots={spots.length}
        data-marks="dots"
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
      {counted && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {spots.map((s, i) => {
            const label = labels[i];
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

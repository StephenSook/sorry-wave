import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { VIEW_HALF_M, type Pt } from "../corner/geometry";
import { canvasFrame } from "../motion/probe";
import { dropAt, type RecordPainter } from "../motion/timeline";

/** Ring size and line in CSS pixels, whatever the drawing's size. */
const RING_RADIUS_PX = 3.2;
const RING_LINE_PX = 1.25;
const RING_ALPHA = 0.62;
const MAX_DPR = 2;

type Frame =
  | { kind: "blank" }
  | { kind: "drop"; elapsedMs: number }
  | { kind: "fade"; alpha: number }
  | { kind: "settled" };

/** Draws one frame of the record layer. */
function render(canvas: HTMLCanvasElement | null, next: Frame, list: Pt[]): void {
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
  g.globalCompositeOperation = "lighter";
  g.strokeStyle = "#ffffff";
  g.lineWidth = RING_LINE_PX * dpr;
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
    const [x, y] = list[i];
    g.globalAlpha = alpha * RING_ALPHA;
    g.beginPath();
    g.arc(
      (x + VIEW_HALF_M) * scale,
      (VIEW_HALF_M - y) * scale,
      RING_RADIUS_PX * dpr * ring,
      0,
      2 * Math.PI,
    );
    g.stroke();
  }
  canvasFrame(performance.now() - started);
}

/**
 * Every crash on file, each a thin ring where it happened, on a 2D canvas over the roads.
 * Rings add their light where they overlap, so a busy spot reads brighter. Georgia records are
 * the same rings: dots only, never a direction.
 */
export function RecordLayer({ points, ref }: { points: Pt[]; ref?: Ref<RecordPainter> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frame = useRef<Frame>({ kind: "blank" });
  const pointsRef = useRef(points);

  const paint = (next: Frame) => {
    frame.current = next;
    render(canvasRef.current, next, pointsRef.current);
  };

  useImperativeHandle(ref, () => ({
    drop: (elapsedMs) => paint({ kind: "drop", elapsedMs }),
    fade: (alpha) => paint({ kind: "fade", alpha }),
    settle: () => paint({ kind: "settled" }),
  }));

  // New records (a live update) redraw at the current moment. No records clears the canvas at
  // once, whatever the moment: a motion that stops part way must not leave its marks behind.
  useLayoutEffect(() => {
    pointsRef.current = points;
    if (points.length === 0 || frame.current.kind === "settled") {
      render(canvasRef.current, frame.current, points);
    }
  }, [points]);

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
        render(canvas, frame.current, pointsRef.current);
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
    const observer = new ResizeObserver(fit);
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
    <canvas
      ref={canvasRef}
      data-testid="record-layer"
      data-records={n}
      data-marks="dots"
      className="pointer-events-none absolute inset-0 size-full"
      {...(n > 0
        ? {
            role: "img",
            "aria-label": `${n} ${n === 1 ? "crash" : "crashes"} on file, each a ring where it happened`,
          }
        : { "aria-hidden": true })}
    />
  );
}

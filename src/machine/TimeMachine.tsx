import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Eras, Neighbours, Records } from "./a11y";
import { type Driver, type HazeState, driver } from "./driver";
import {
  dateZ,
  glyphs,
  HEIGHT,
  matchesKey,
  timeAxis,
  yearTicks,
  type Glyph,
  type Axis,
} from "./glyphs";
import { useHistory, type HistoryPile } from "./useHistory";
import { useMotion } from "../prefs/motion";
import { monthYear } from "../components/count";
import type { CornerSlug } from "../routes/corners";
import { animate } from "./motion";
import { HAZE_WORDS } from "./words";
import { OSM_CREDIT, OSM_COPYRIGHT_URL } from "../../data/attribution";
import { CreditLine } from "../components/CreditLine";

type Props = {
  corner: CornerSlug;
  land?: { key: string; id: number };
  /** The page's full width; otherwise the view fits the drawing's square frame. */
  wide?: boolean;
  fail: () => void;
};
type Live = NonNullable<ReturnType<typeof useHistory>["live"]>;
type SceneProps = Props & {
  axis: Axis;
  rows: Glyph[];
  live: Live;
  selection?: string;
  summary: string;
  setLidarCorner: (corner: CornerSlug | undefined) => void;
  haze: boolean;
  setHaze: (haze: { corner: CornerSlug; state: HazeState }) => void;
  controllerRef: RefObject<Driver | null>;
  root: RefObject<HTMLDivElement | null>;
};

function Scene({
  controllerRef,
  corner,
  axis,
  rows,
  root,
  live,
  land,
  selection,
  summary,
  setLidarCorner,
  haze,
  setHaze,
  fail,
}: SceneProps) {
  const get = useThree((state) => state.get);
  const previous = useRef(live.neighboursPublic);
  const hazeRef = useRef(haze);
  useLayoutEffect(() => {
    const container = root.current!;
    const api = driver(get(), corner, rows, axis, {
      handle: container.querySelector("[data-testid=date-handle]")!,
      rail: container.querySelector("[data-rail]")!,
      labels: container.querySelector("[data-stacks]")!,
      readout: container.querySelector("[data-readout]"),
      range: container.querySelector("input[type=range]")!,
      onLidarLoaded: () => setLidarCorner(corner),
      onLidarRemoved: () => setLidarCorner(undefined),
      onHaze: (state) => setHaze({ corner, state }),
    });
    controllerRef.current = api;
    api.haze(hazeRef.current);
    const canvas = get().gl.domElement;
    canvas.setAttribute("role", "img");
    canvas.addEventListener("webglcontextlost", fail);
    return () => {
      canvas.removeEventListener("webglcontextlost", fail);
      controllerRef.current = null;
      api.dispose();
      setLidarCorner(undefined);
    };
  }, [controllerRef, corner, rows, axis, get, root, fail, setLidarCorner, setHaze]);
  useLayoutEffect(() => {
    hazeRef.current = haze;
    controllerRef.current?.haze(haze);
  }, [controllerRef, haze]);
  useLayoutEffect(() => {
    get().gl.domElement.setAttribute("aria-label", summary);
    controllerRef.current?.select(selection);
  }, [get, controllerRef, summary, selection, rows]);
  useEffect(() => {
    const added = live.neighboursPublic > previous.current;
    previous.current = live.neighboursPublic;
    const key = live.latestMovement;
    void controllerRef.current?.arrive(key, !!key && key === land?.key, !added).catch(fail);
  }, [live.neighboursPublic, live.latestMovement, controllerRef, rows, land, fail]);
  // Positive priority lets the driver start the clock *after* the upload draw.
  useFrame(({ size }) => controllerRef.current?.frame(size.width, size.height), 1);
  return null;
}

function History({ pile, live, ...props }: Props & { pile: HistoryPile; live: Live }) {
  const [now] = useState(() => Date.now());
  const axis = useMemo(() => timeAxis(pile.corner, now), [pile, now]);
  const rows = useMemo(() => glyphs(pile, axis), [pile, axis]);
  const controllerRef = useRef<Driver | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; time: number; span: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [lidarCorner, setLidarCorner] = useState<CornerSlug>();
  // The haze is off until someone turns it on, and its switch shows only where it can be drawn.
  const [hazeOn, setHazeOn] = useState(false);
  const [hazeCorner, setHazeCorner] = useState<{ corner: CornerSlug; state: HazeState }>();
  const hazeState = hazeCorner?.corner === props.corner ? hazeCorner.state : undefined;
  const hazeShown = hazeOn && hazeState === "ready";
  const hazeNote = useId();
  const [pick, setPick] = useState<{ glyph: Glyph | null; landId?: number; count: number }>();
  const picked =
    pick && pick.landId === props.land?.id && pick.count === live.neighboursPublic
      ? pick.glyph
      : undefined;
  function setPicked(glyph: Glyph | null) {
    setPick({ glyph, landId: props.land?.id, count: live.neighboursPublic });
  }
  const [mode] = useMotion();
  const wide = useRef(false);
  const nyc = props.corner === "nyc-atlantic-flatbush";
  const selected =
    pile.corner.sourceKind === "dots"
      ? undefined
      : picked === undefined
        ? (props.land?.key ?? live.latestMovement)
        : picked?.key;
  const { radiusM, windowStart, windowEnd, title, attribution, eraNotes } = pile.corner;
  // The OSM credit has its own link below, so it is not repeated under Sources.
  const moreSources = attribution.slice(1).filter((a) => a !== OSM_CREDIT);
  if (lidarCorner === props.corner)
    moreSources.push("Lidar: USGS 3D Elevation Program (public domain)");
  const scope =
    "within " + radiusM + " m, " + monthYear(windowStart) + " to " + monthYear(windowEnd);
  const count = pile.rowsHidden
    ? "Crash locations withheld"
    : rows.length + (rows.length === 1 ? " crash" : " crashes");
  const matches = rows.filter((g) => matchesKey(g, selected)).length;
  const summary =
    title +
    ". " +
    count +
    " " +
    scope +
    ". Higher marks are later." +
    (selected && !pile.rowsHidden ? " " + matches + " matches." : "") +
    (hazeShown ? " Haze: " + HAZE_WORDS.label.toLowerCase() + "." : "");

  useLayoutEffect(() => {
    const el = panel.current!;
    if (
      !window.matchMedia("(min-width: 64rem)").matches ||
      mode === "reduce" ||
      wide.current === expanded
    ) {
      el.style.width = "";
      wide.current = expanded;
      return;
    }
    wide.current = expanded;
    const tween = animate("view.refit", el, {
      startAt: { width: expanded ? 0 : 310 },
      width: expanded ? 310 : 0,
      duration: 0.3,
      ease: "power2.out",
      onComplete: () => {
        el.style.width = "";
      },
    });
    return () => {
      tween.kill();
    };
  }, [expanded, mode]);

  const go = (time: number) => controllerRef.current?.scrub(time, true);
  return (
    // The drawing's frame gives the border; the view fills it.
    <div ref={root} className="bg-bg">
      <div className="flex flex-wrap items-center gap-x-5 border-b border-line bg-panel p-4">
        <div className="mr-auto flex flex-wrap items-center gap-x-5">
          <p className="font-display text-sm text-ink tabular-nums sm:text-lg">
            {pile.rowsHidden ? count : <span data-readout="" aria-live="polite" />}
          </p>
          {live.neighboursPublic > 0 && <Neighbours count={live.neighboursPublic} />}
        </div>
        {selected && !pile.rowsHidden && (
          <button
            className="text-sm text-accent underline"
            onClick={() => {
              setPicked(null);
              controllerRef.current?.select();
            }}
          >
            {matches} matches / Clear
          </button>
        )}
        <button
          className="min-h-11 font-display text-button text-accent uppercase"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Records
        </button>
      </div>
      <div className={props.wide ? "lg:flex" : undefined}>
        <div className="relative mx-auto w-full max-w-[46rem] min-w-0 lg:flex-1">
          <div
            className={(props.wide ? "h-[clamp(24rem,78dvh,48rem)]" : "aspect-square") + " pl-24"}
          >
            {/* Positioned, so the canvas's own width never widens the page on a phone. */}
            <div className="absolute inset-y-0 right-0 left-24">
              <Canvas
                orthographic
                frameloop="demand"
                dpr={[1, 2]}
                gl={{ antialias: true, alpha: true }}
                flat
              >
                <Scene
                  {...props}
                  live={live}
                  rows={rows}
                  axis={axis}
                  summary={summary}
                  setLidarCorner={setLidarCorner}
                  haze={hazeOn && hazeState !== "lost"}
                  setHaze={setHazeCorner}
                  controllerRef={controllerRef}
                  root={root}
                  selection={selected}
                />
              </Canvas>
            </div>
            <div
              data-stacks=""
              className="pointer-events-none absolute inset-y-0 right-0 left-24 overflow-hidden"
            />
          </div>
          <div data-rail="" className="absolute top-1/2 left-12 w-px -translate-y-1/2 bg-kerb">
            {yearTicks(axis).map(({ year, label }) => (
              <span
                key={year}
                style={{ bottom: (100 * dateZ(axis, Date.UTC(year, 0))) / HEIGHT + "%" }}
                className="absolute -left-1 h-px w-2 bg-kerb"
              >
                {label && (
                  <span
                    data-year={year}
                    className="absolute left-3 -translate-y-1/2 font-display text-sm text-ink-body tabular-nums"
                  >
                    {year}
                  </span>
                )}
              </span>
            ))}
            {nyc &&
              ["2016-12", "2017-10", "2026-11"].map((month) => (
                <span
                  key={month}
                  className="absolute -left-2 h-0.5 w-4 bg-info"
                  style={{ bottom: (100 * dateZ(axis, Date.parse(month + "-01"))) / HEIGHT + "%" }}
                />
              ))}
            <div
              data-testid="date-handle"
              aria-hidden="true"
              className="absolute -left-12 flex min-h-11 w-24 -translate-y-1/2 cursor-grab touch-none items-center justify-center gap-1.5 rounded-2xl border border-accent bg-panel font-display text-sm whitespace-nowrap text-accent uppercase tabular-nums select-none before:h-1.5 before:w-2 before:border-y before:border-current after:pointer-events-none after:absolute after:left-full after:h-px after:w-[var(--leader)] after:bg-accent active:cursor-grabbing"
              onPointerDown={(event) => {
                const el = event.currentTarget;
                el.setPointerCapture(event.pointerId);
                drag.current = {
                  time: Number(el.dataset.time),
                  y: event.clientY,
                  span: el.parentElement!.getBoundingClientRect().height,
                };
              }}
              onPointerMove={(event) => {
                const d = drag.current;
                if (d && event.currentTarget.hasPointerCapture(event.pointerId))
                  controllerRef.current?.scrub(
                    d.time + ((d.y - event.clientY) / d.span) * (axis.end - axis.start),
                    false,
                  );
              }}
              onLostPointerCapture={(event) => {
                drag.current = null;
                go(Number(event.currentTarget.dataset.time));
              }}
            />
          </div>
        </div>
        <div
          ref={panel}
          className={
            "max-h-[56dvh] overflow-auto bg-panel " + (expanded ? "lg:w-[310px]" : "lg:w-0")
          }
        >
          {expanded && (
            <Records
              rows={rows}
              selected={selected}
              nyc={nyc}
              choose={(g) => {
                setPicked(g);
                controllerRef.current?.focus(g);
              }}
            />
          )}
        </div>
      </div>
      <label className="flex items-center gap-4 border-t border-line px-4 font-display text-label uppercase">
        Through
        <input
          type="range"
          aria-label="Through month"
          className="h-11 min-w-0 flex-1 accent-accent"
          min={axis.start}
          max={axis.end}
          step={1}
          defaultValue={axis.end}
          onChange={(e) => go(e.currentTarget.valueAsNumber)}
          onKeyDown={(e) => {
            if (!["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].includes(e.key)) return;
            e.preventDefault();
            const d = new Date(e.currentTarget.valueAsNumber);
            const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : -1;
            const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step);
            controllerRef.current?.scrub(month, false);
          }}
        />
      </label>
      {nyc && <Eras go={go} />}
      <div className="space-y-2 p-4 text-micro text-ink-dim">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-body">
          <span>Higher is later.</span>
          <span className="inline-flex items-center gap-1.5">
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" className="fill-ink">
              <path d="M8 1 15 9H10V15H6V9H1Z" />
            </svg>
            Arrow: approach.
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2 rounded-full bg-ink" />
            Dot: location only.
          </span>
          {hazeState === "ready" && (
            // The swatch fades like the haze: thicker gold, more records. The words carry it.
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={hazeOn}
                aria-describedby={hazeNote}
                onChange={(e) => setHazeOn(e.currentTarget.checked)}
              />
              <span
                aria-hidden="true"
                className="h-2.5 w-6 rounded-sm bg-linear-to-r from-accent/10 to-accent/80"
              />
              {HAZE_WORDS.label}
            </label>
          )}
        </p>
        {/* Hidden until ticked, yet it still describes the box, so it is heard first. */}
        {hazeState === "ready" && (
          <p id={hazeNote} hidden={!hazeShown} className="text-sm text-ink-body">
            {HAZE_WORDS.note}
          </p>
        )}
        {hazeState === "lost" && (
          <p role="status" className="text-sm text-ink-body">
            {HAZE_WORDS.lost}
          </p>
        )}
        {/* The crash source's own credit stays in view wherever its records are drawn. */}
        {attribution[0] && (
          <p className="max-w-[70ch]">
            <CreditLine text={attribution[0]} />
          </p>
        )}
        <a href={OSM_COPYRIGHT_URL} className="block w-fit underline">
          {OSM_CREDIT}
        </a>
        {(eraNotes || moreSources.length > 0) && (
          <details>
            <summary>Sources</summary>
            {eraNotes && <p>{eraNotes}</p>}
            {moreSources.map((a) => (
              <p key={a}>
                <CreditLine text={a} />
              </p>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}

export default function TimeMachine(props: Props) {
  const { pile, live } = useHistory(props.corner);
  if (pile === null || live === null) return <p>No history for this corner.</p>;
  if (!pile || !live) return <p role="status">Loading records...</p>;
  return <History {...props} pile={pile} live={live} />;
}

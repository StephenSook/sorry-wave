import type { FunctionReturnType } from "convex/server";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { api } from "../../convex/_generated/api";
import { OSM_CREDIT } from "../../data/attribution";
import { useGeometry } from "../corner/useGeometry";
import { legLabels, roadPaths, type Pt } from "../corner/geometry";
import { movedThatWay } from "../kernel/movements";
import { clearLand, markCoreReady, resetProbe } from "../motion/probe";
import {
  lightAt,
  pileLightMs,
  playCornerDraw,
  playPileLight,
  playRecordsDrop,
  type Running,
} from "../motion/timeline";
import { motionMode, onMotionChange } from "../prefs/motion";
import { cornerStreets, type CornerSlug } from "../routes/corners";
import { countLine, HIDDEN_ROWS_LINE, MARK_LEGEND, stageLabel } from "./count";
import { countAsOf } from "./freshness";
import { CreditLine } from "./CreditLine";
import { RecordLayer, type RecordLayerHandle } from "./RecordLayer";
import { RoadLabels, RoadLayer } from "./RoadLayer";

export type CornerPile = FunctionReturnType<typeof api.corners.pile>;
export type CornerLive = FunctionReturnType<typeof api.corners.live>;

/**
 * An arrow for the pile to light: landed, shared in a link, or waiting for Save. A new `id`
 * lights again, except when the arrow that waited for Save lands on the same records.
 */
export interface StageLight {
  id: string;
  movementKey: string;
  /** Not saved yet: its light never marks a land lit (the probe and the match cue). */
  waiting?: boolean;
}

type Intro = "none" | "reduce" | "full";

/** How long the records may take before the page says they did not load. */
export const RECORDS_TIMEOUT_MS = 10_000;
const RECORDS_FAILED_LINE = "Records did not load.";

/** How the intro runs: not at all with ?nointro, as a fade in reduced motion, else in full. */
function introMode(): Intro {
  if (new URLSearchParams(window.location.search).has("nointro")) return "none";
  return motionMode() === "reduce" ? "reduce" : "full";
}

/**
 * The corner drawing: the real streets of the corner (from its static road file) with every
 * crash on file drawn where the record places it (from corners.pile), with its credit and
 * count. `pile` and `live` are undefined while their queries load; a null pile
 * means the backend has no records for this corner.
 */
export function CornerStage({
  corner,
  pile,
  live,
  recordsFailed = false,
  secondScreen = false,
  overlay,
  aside,
  light,
  switcher,
  years,
  wide = false,
}: {
  corner: CornerSlug;
  pile: CornerPile | undefined;
  live: CornerLive | undefined;
  /** The records query threw: say so instead of waiting. */
  recordsFailed?: boolean;
  /** Give live words the wide column and put the credits below both columns. */
  secondScreen?: boolean;
  /** Drawn over the records: a person's arrow and the legs to tap. */
  overlay?: ReactNode;
  /** The talk panel: under the legend on a wide screen, under the count line on a phone. */
  aside?: ReactNode;
  /**
   * A landed arrow's movement key: records with a vehicle that moved the same way light
   * (pile.light), the rest dim. A new `id` lights again. Only records with a movement can match, so a corner
   * drawn with dots never lights by movement.
   */
  light?: StageLight | null;
  /** A row at the top edge of the frame: the Now | Years switch. */
  switcher?: ReactNode;
  /**
   * The years view, drawn in the frame in place of the drawing. The drawing stays mounted, only
   * hidden, so a person's arrow and the lit records are there when they switch back.
   */
  years?: ReactNode;
  /** Give the frame the page's full width, with the talk panel below it. */
  wide?: boolean;
}) {
  const geometry = useGeometry(corner);
  const ready = geometry !== undefined && geometry !== "failed" ? geometry : null;
  const roads = useMemo(() => (ready ? roadPaths(ready) : []), [ready]);
  const labels = useMemo(() => (ready ? legLabels(ready) : []), [ready]);
  const radiusM = pile?.corner.radiusM ?? ready?.radius_m ?? 40;

  // Rows hidden means nothing is drawn, whatever the pile holds.
  const records = pile?.rowsHidden === true ? undefined : pile?.records;
  const points = useMemo<Pt[]>(() => (records ?? []).map((r) => [r.x, r.y] as const), [records]);
  const lightKey = light?.movementKey ?? null;
  const matching = useMemo(() => {
    if (lightKey === null || pile?.corner.sourceKind !== "arrows" || !records) return null;
    return records.map((r) => movedThatWay(r, lightKey));
  }, [lightKey, pile, records]);

  // Read once; a later switch to reduced motion only ever finishes motions, never restarts them.
  const [startIntro] = useState(introMode);
  const intro = useRef<Intro>(startIntro);
  const stageRef = useRef<HTMLDivElement>(null);
  const painter = useRef<RecordLayerHandle>(null);
  /** How long until records.drop may start, by corner.draw's own clock; null until it begins. */
  const dropDelay = useRef<(() => number) | null>(null);
  const dropped = useRef(false);
  const dropping = useRef<Running | null>(null);
  const drawing = useRef<Running | null>(null);

  useEffect(() => {
    resetProbe();
  }, []);

  // Reduced motion turned on part way: every running motion jumps to its end state, and any
  // motion still to come runs as the reduced fade.
  useEffect(
    () =>
      onMotionChange(() => {
        if (motionMode() !== "reduce" || intro.current !== "full") return;
        intro.current = "reduce";
        drawing.current?.finish();
        dropping.current?.finish();
      }),
    [],
  );

  // M1 corner.draw, as soon as the roads are in the page and before they first paint.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const mode = intro.current;
    if (!stage || roads.length === 0) return;
    if (mode === "none") {
      dropDelay.current = () => 0;
      return;
    }
    const draw = playCornerDraw(stage, mode);
    drawing.current = draw;
    dropDelay.current = draw.dropDelayMs;
    return () => {
      dropDelay.current = null;
      drawing.current = null;
      draw.kill();
    };
  }, [roads]);

  // A running drop stops only when the drawing itself changes or goes.
  useLayoutEffect(
    () => () => {
      dropping.current?.kill();
      dropping.current = null;
    },
    [roads],
  );

  // M2 records.drop, once M1 is far enough along and the records are here. It runs after the
  // M1 effect above, so it sees M1's start. Records that change while the drop runs do not
  // restart it: the painter draws whatever records it holds at each frame. Records that change
  // after the drop has run are drawn at once, with no new motion.
  useLayoutEffect(() => {
    const delay = dropDelay.current;
    const mode = intro.current;
    if (delay === null || painter.current === null || points.length === 0) return;
    if (dropping.current !== null) return;
    // A shared movement can light before the roads load. Do not paint over it on arrival.
    if (matching !== null) {
      dropped.current = true;
      return;
    }
    if (mode === "none" || dropped.current) {
      painter.current.settle();
      return;
    }
    const marks = painter.current.marks();
    dropping.current = playRecordsDrop(marks, mode, delay(), {
      drop: (t) => painter.current?.drop(t),
      fade: (a) => painter.current?.fade(a),
      settle: () => {
        dropped.current = true;
        dropping.current = null;
        painter.current?.settle();
      },
    });
  }, [roads, points, matching]);

  // M5 pile.light, in the same commit as the land, so its first frame follows within a tick.
  // A new id lights again, except when the arrow that waited for Save lands on the same
  // records: the match already showed, and the save keeps it lit rather than flash the dimmed
  // marks back. Its end frame is painted again on the next frame, after the land is marked, so
  // the land still gets its lit mark. A waiting arrow's own light never marks a land lit.
  const lightId = light?.id ?? null;
  const waitingLight = light?.waiting === true;
  const shown = useRef<{ matching: boolean[]; run: Running; waiting: boolean } | null>(null);
  useLayoutEffect(() => {
    const now = shown.current;
    if (lightId === null || matching === null || painter.current === null) {
      now?.run.kill();
      shown.current = null;
      return;
    }
    if (now !== null && now.waiting && !waitingLight && now.matching === matching) {
      shown.current = { ...now, waiting: false };
      const frame = requestAnimationFrame(() => {
        now.run.finish();
        painter.current?.light(lightAt(pileLightMs(motionMode()), motionMode()));
      });
      return () => cancelAnimationFrame(frame);
    }
    now?.run.kill();
    if (waitingLight) clearLand();
    if (dropping.current !== null) dropping.current.finish();
    const run = playPileLight(motionMode(), (frame) => painter.current?.light(frame));
    shown.current = { matching, run, waiting: waitingLight };
  }, [lightId, matching, waitingLight]);
  useLayoutEffect(
    () => () => {
      shown.current?.run.kill();
      shown.current = null;
    },
    [],
  );
  // Lit, then no longer: the marks go back to how they settled.
  const wasLit = useRef(false);
  useLayoutEffect(() => {
    if (lightId !== null) wasLit.current = true;
    else if (wasLit.current) {
      wasLit.current = false;
      painter.current?.settle();
    }
  }, [lightId]);

  // bb:core-ready: the first frame that shows the roads, once the records query has answered.
  const answered = pile !== undefined;
  useEffect(() => {
    if (roads.length === 0 || !answered) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => markCoreReady());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [roads, answered]);

  // A records query that never answers would leave the count empty for good, so after a while
  // one plain line says the records did not load.
  const waiting = pile === undefined;
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOverdue(true), RECORDS_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const recordsLost = recordsFailed || (waiting && overdue);

  // The map's own credit shows whenever the streets do, whatever the records query says.
  const credits = useMemo(() => {
    const lines = pile?.corner.attribution ?? [];
    return ready && !lines.includes(OSM_CREDIT) ? [...lines, OSM_CREDIT] : lines;
  }, [pile, ready]);

  const hidden = pile?.rowsHidden === true;
  const asOf = pile
    ? countAsOf({
        retrievedAt: pile.corner.retrievedAt,
        checkedAt: pile.corner.refresh?.checkedAt,
        changedAt: pile.corner.refresh?.changedAt,
      })
    : undefined;
  const count =
    pile && live
      ? countLine({
          recordsTotal: live.recordsTotal,
          radiusM: pile.corner.radiusM,
          windowStart: pile.corner.windowStart,
          windowEnd: pile.corner.windowEnd,
          neighboursPublic: live.neighboursPublic,
          asOf,
        })
      : null;

  // The seed puts the source first. Keep longer notices, like Chicago's disclaimer,
  // outside the frame so they never cover the drawing or push the controls down.
  const caption = credits.filter((line, i) => secondScreen || i === 0 || line === OSM_CREDIT);
  const creditList = (
    <ul
      data-testid="credits"
      role="list"
      className={
        secondScreen
          ? "border-t border-line pt-2 text-micro text-ink-dim lg:col-span-2"
          : "border-t border-line px-2 py-1 text-micro leading-tight text-ink-body empty:hidden"
      }
    >
      {caption.map((line) => (
        <li key={line} className={secondScreen ? "mr-2 inline" : undefined}>
          <CreditLine text={line} />
        </li>
      ))}
    </ul>
  );

  return (
    <section
      aria-label="Corner drawing"
      className={
        secondScreen
          ? "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)] lg:items-start lg:gap-x-10"
          : wide
            ? "flex flex-col gap-3 short-wide:contents"
            : "flex flex-col gap-3 lg:flex-row lg:items-start lg:gap-10 short-wide:contents"
      }
    >
      <div
        ref={stageRef}
        data-testid="stage"
        role="group"
        aria-label={stageLabel(
          cornerStreets(corner),
          pile && live ? live.recordsTotal : null,
          radiusM,
          asOf,
        )}
        className={`reticle shrink-0 overflow-hidden border border-line bg-bg ${
          secondScreen
            ? "w-[min(100%,max(24rem,calc(100svh-19rem)))]"
            : wide
              ? "w-full short-wide:col-span-2"
              : // With the switch row (2.75rem) on top, the square gives up the same height, so
                // the frame keeps its cap on the window's height.
                switcher
                ? "w-[min(100%,max(16rem,calc(100svh-27.75rem)))] self-center lg:w-[min(100%,max(24rem,calc(100svh-25.25rem)))] lg:max-w-[54%] lg:self-start short-wide:col-start-1 short-wide:row-span-3 short-wide:row-start-1 short-wide:w-full short-wide:max-w-none short-wide:self-start"
                : "w-[min(100%,max(16rem,calc(100svh-25rem)))] self-center lg:w-[min(100%,max(24rem,calc(100svh-22.5rem)))] lg:max-w-[54%] lg:self-start short-wide:col-start-1 short-wide:row-span-3 short-wide:row-start-1 short-wide:w-full short-wide:max-w-none short-wide:self-start"
        }`}
      >
        {switcher}
        {years}
        <div
          hidden={Boolean(years)}
          className={`@container relative mx-auto aspect-square w-full ${secondScreen ? "" : switcher ? "short-wide:max-w-[max(10rem,calc(100svh-15.75rem))]" : "short-wide:max-w-[max(10rem,calc(100svh-13rem))]"}`}
        >
          {ready && (
            <>
              <div data-fade="" className="absolute inset-0">
                <RoadLayer roads={roads} radiusM={radiusM} />
              </div>
              <div data-fade="" className="absolute inset-0">
                <RoadLabels labels={labels} radiusM={radiusM} />
              </div>
            </>
          )}
          <RecordLayer
            ref={painter}
            points={points}
            matching={matching}
            streets={labels}
            asOf={asOf}
          />
          {overlay}
          {geometry === "failed" && (
            <p className="absolute inset-0 grid place-items-center p-6 text-center text-body text-ink-dim">
              The street drawing did not load. Reload the page to try again.
            </p>
          )}
        </div>
        {/* The years view gives its own credits. */}
        {!secondScreen && !years && creditList}
      </div>

      <div
        className={
          secondScreen
            ? "flex min-w-0 flex-col gap-4 lg:self-center"
            : "flex min-w-0 flex-col gap-3 lg:max-w-sm lg:gap-4 lg:pt-1"
        }
      >
        <p
          data-testid="count-line"
          className="min-h-[2lh] text-body text-ink text-pretty lg:-order-2"
        >
          {count ?? (recordsLost ? RECORDS_FAILED_LINE : null)}
        </p>
        {/* The talk panel: under the count line on a phone, under the legend on a wide screen. */}
        {aside && (
          <div className={secondScreen ? "-order-3" : "flex flex-col gap-4 lg:pt-2"}>{aside}</div>
        )}
        {!hidden && points.length > 0 && geometry !== "failed" && (
          <p className="flex items-center gap-2.5 text-micro text-ink-body lg:-order-1">
            <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3 shrink-0" fill="none">
              <circle cx="6" cy="6" r="4" stroke="#fff" strokeOpacity="0.8" strokeWidth="1.25" />
            </svg>
            {MARK_LEGEND}
          </p>
        )}
        {hidden && <p className="text-micro text-ink-body lg:-order-1">{HIDDEN_ROWS_LINE}</p>}
        {!secondScreen &&
          credits
            .filter((line) => !caption.includes(line))
            .map((line) => (
              <p key={line} className="text-micro text-ink-dim">
                <CreditLine text={line} />
              </p>
            ))}
      </div>
      {secondScreen && creditList}
    </section>
  );
}

import { useQuery } from "convex/react";
import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { api } from "../../convex/_generated/api";
import { usePile } from "../corner/usePile";
import type { Maneuver } from "../../convex/parse/grammar";
import { OSM_CREDIT } from "../../data/attribution";
import { moveFor } from "../corner/arrow";
import { roadPaths, type Pt } from "../corner/geometry";
import { useGeometry } from "../corner/useGeometry";
import { TURN } from "../kernel/api";
import { splitMovementKey } from "../kernel/movements";
import { useKernel } from "../kernel/useKernel";
import { playPileLight } from "../motion/timeline";
import { motionMode } from "../prefs/motion";
import { cornerStreets, type CornerSlug } from "../routes/corners";
import { stageLabel } from "./count";
import { countAsOf } from "./freshness";
import { CreditLine } from "./CreditLine";
import { HOME_CORNER_CAPTION, HOME_CORNER_FIGURE, HOME_CORNER_SQUARE } from "./homeCornerLayout";
import { RecordLayer, type RecordLayerHandle } from "./RecordLayer";
import { RoadLayer } from "./RoadLayer";
import { VoiceArrow } from "./VoiceArrow";

export const NO_STORIES_LINE = "No stories yet";
export const STREETS_FAILED_LINE = "The street drawing did not load. Reload the page to try again.";

function isManeuver(value: string): value is Maneuver {
  return Object.hasOwn(TURN, value);
}

/**
 * Home's live corner: the corner's streets and every crash on file (corners.pile), with the
 * newest public story's arrow and the crashes that went its way lit (corners.live without a
 * room: its public pile never holds a judge room's stories). With no public story it shows the
 * crashes only and says so; it never draws an arrow nobody told. Loaded lazily, after the page.
 */
export default function HomeCorner({ corner }: { corner: CornerSlug }) {
  const pile = usePile(corner);
  const live = useQuery(api.corners.live, { slug: corner });
  const kernel = useKernel();
  const geometry = useGeometry(corner);
  const failed = geometry === "failed";
  const ready = geometry !== undefined && !failed ? geometry : null;
  const roads = useMemo(() => (ready ? roadPaths(ready) : []), [ready]);
  const radiusM = pile?.corner.radiusM ?? ready?.radius_m ?? 40;

  const records = pile?.rowsHidden === true ? undefined : pile?.records;
  const points = useMemo<Pt[]>(() => (records ?? []).map((r) => [r.x, r.y] as const), [records]);
  const latest = live?.latestMovement ?? null;
  const legs = pile?.corner.legs ?? null;

  const move = useMemo(() => {
    const split = latest ? splitMovementKey(latest) : null;
    if (!kernel || !legs || !split || !isManeuver(split.maneuver)) return null;
    try {
      return moveFor(kernel, legs, split.legId, split.maneuver);
    } catch {
      return null;
    }
  }, [kernel, legs, latest]);

  // Only a corner drawn with arrows has records with a movement to light, and only while the
  // arrow that explains the light is drawn.
  const matching = useMemo(() => {
    if (move === null || latest === null || pile?.corner.sourceKind !== "arrows" || !records)
      return null;
    return records.map((r) => "movementKey" in r && r.movementKey === latest);
  }, [move, latest, pile, records]);

  const painter = useRef<RecordLayerHandle>(null);
  useLayoutEffect(() => {
    if (!painter.current || points.length === 0) return;
    if (matching === null) {
      painter.current.settle();
      return;
    }
    const run = playPileLight(motionMode(), (frame) => painter.current?.light(frame));
    return () => run.kill();
  }, [points, matching]);

  const total = pile && live ? live.recordsTotal : null;
  const asOf = pile
    ? countAsOf({
        retrievedAt: pile.corner.retrievedAt,
        checkedAt: pile.corner.refresh?.checkedAt,
        changedAt: pile.corner.refresh?.changedAt,
      })
    : undefined;
  const captionId = useId();
  const credits = [pile?.corner.attribution[0], ready ? OSM_CREDIT : undefined].filter(
    (line): line is string => Boolean(line),
  );

  return (
    <figure className={HOME_CORNER_FIGURE}>
      <div
        data-testid="home-corner"
        role="group"
        aria-labelledby={captionId}
        className={`reticle border border-line bg-bg ${HOME_CORNER_SQUARE}`}
      >
        <div className="@container relative aspect-square w-full">
          {ready && (
            <div className="absolute inset-0">
              <RoadLayer roads={roads} radiusM={radiusM} />
            </div>
          )}
          {failed ? (
            <p className="absolute inset-0 grid place-items-center p-4 text-center text-micro text-ink-dim">
              {STREETS_FAILED_LINE}
            </p>
          ) : (
            <>
              <RecordLayer ref={painter} points={points} matching={matching} asOf={asOf} />
              {move && <VoiceArrow moves={[move]} look="landed" engine="story" />}
            </>
          )}
        </div>
      </div>
      <figcaption className={HOME_CORNER_CAPTION}>
        <span id={captionId} className="text-label text-ink">
          {stageLabel(cornerStreets(corner), total, radiusM, asOf)}
        </span>
        {live && live.neighboursPublic === 0 && (
          <span className="font-display text-label text-ink uppercase">{NO_STORIES_LINE}</span>
        )}
        {credits.map((line) => (
          <span key={line} className="block">
            <CreditLine text={line} />
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/**
 * The crash data's other notices, in full (Chicago's disclaimer): too long for the corner's
 * caption on a phone's first screen, so the home page shows them at its foot.
 */
export function HomeNotices({ corner }: { corner: CornerSlug }) {
  const pile = usePile(corner);
  const lines = (pile?.corner.attribution ?? []).slice(1).filter((line) => line !== OSM_CREDIT);
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-micro leading-snug text-ink-dim">
      {lines.map((line) => (
        <p key={line}>
          <CreditLine text={line} />
        </p>
      ))}
    </div>
  );
}

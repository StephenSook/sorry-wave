import { useQuery } from "convex/react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { usePile } from "../corner/usePile";
import { YearsView } from "../machine/SeeTheYears";
import { useYearsLand, yearsSupported } from "../machine/yearsLand";
import type { RoomKind } from "../room/device";
import { cornerName, type CornerSlug } from "../routes/corners";
import { JUDGE_ROOM_CORNER, leaveJudgeRoom } from "../routes/judgeRoom";
import { Link } from "../routes/Link";
import { paths } from "../routes/match";
import { CornerStage, type StageLight } from "./CornerStage";
import { ViewSwitch, type CornerView } from "./ViewSwitch";

// The talk panel, its parser, scrub and speech client load after the corner has drawn.
const LoopPanel = lazy(() => import("./LoopPanel"));

/**
 * In place of the talk panel on a server that holds no crash records for the corner, as on a
 * fresh clone, which has no Georgia rows. The panel would wait there for ever.
 */
function NoRecords({ corner }: { corner: CornerSlug }) {
  return (
    <div className="flex flex-col items-start gap-2 text-body text-ink-body">
      <p>No crash records are loaded for this corner.</p>
      {corner !== JUDGE_ROOM_CORNER && (
        <Link
          to={paths.corner(JUDGE_ROOM_CORNER)}
          className="inline-flex min-h-11 items-center text-accent underline underline-offset-4 hover:text-ink"
        >
          Open {cornerName(JUDGE_ROOM_CORNER)}
        </Link>
      )}
    </div>
  );
}

/**
 * A corner page's drawing with the loop on it: the records and counts from Convex, a layer
 * over the drawing for a person's arrow, and the talk panel beside it (LoopPanel). A switch on
 * the frame swaps the drawing for the years view, which opens only when the person asks.
 */
export function CornerLoop({ corner, kind }: { corner: CornerSlug; kind: RoomKind }) {
  const pile = usePile(corner);
  const live = useQuery(api.corners.live, { slug: corner });
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [light, setLight] = useState<StageLight | null>(null);
  const [view, setView] = useState<CornerView>("now");
  const [wide, setWide] = useState(false);
  const [yearsAvailable, setYearsAvailable] = useState(yearsSupported);
  const land = useYearsLand(corner);
  const switchRow = useRef<HTMLDivElement>(null);
  const years = view === "years" && yearsAvailable;

  const fail = useCallback(() => {
    setYearsAvailable(false);
    setView("now");
  }, []);
  // A telling draws on the drawing, so it brings the drawing back.
  const showNow = useCallback(() => setView("now"), []);
  // From the talk panel, after a save: the frame may be above the fold on a phone.
  const showYears = useCallback(() => {
    setView("years");
    const reduce = document.documentElement.dataset.motion === "reduce";
    switchRow.current?.scrollIntoView?.({
      block: "nearest",
      behavior: reduce ? "auto" : "smooth",
    });
  }, []);

  return (
    <CornerStage
      corner={corner}
      pile={pile}
      live={live}
      overlay={<div ref={setHost} className="pointer-events-none absolute inset-0" />}
      switcher={
        <div
          ref={switchRow}
          className="flex scroll-mt-4 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel"
        >
          <ViewSwitch
            view={years ? "years" : "now"}
            onView={setView}
            yearsAvailable={yearsAvailable}
          />
          {years && (
            <button
              type="button"
              aria-pressed={wide}
              onClick={() => setWide(!wide)}
              className="hidden min-h-11 px-4 font-display text-label text-ink-body uppercase hover:text-ink lg:inline-flex lg:items-center"
            >
              Full width
            </button>
          )}
        </div>
      }
      years={years ? <YearsView corner={corner} land={land} wide={wide} fail={fail} /> : undefined}
      wide={years && wide}
      aside={
        <Suspense fallback={null}>
          {pile === null ? (
            <NoRecords corner={corner} />
          ) : (
            <LoopPanel
              corner={corner}
              kind={kind}
              pile={pile}
              host={host}
              onLight={setLight}
              onTelling={showNow}
              onYears={yearsAvailable ? showYears : undefined}
            />
          )}
          {kind === "judge" && (
            <button
              type="button"
              onClick={leaveJudgeRoom}
              className="min-h-11 self-start text-micro text-ink-body underline underline-offset-4 hover:text-ink"
            >
              Leave judge room
            </button>
          )}
        </Suspense>
      }
      light={light}
    />
  );
}

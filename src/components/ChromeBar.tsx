import { navigate } from "../routes/history";
import { Link } from "../routes/Link";
import { leaveJudgeRoom, useJudgeRoom } from "../routes/judgeRoom";
import { paths, routeCorner, type Route } from "../routes/match";
import { CornerName } from "./CornerName";
import { MotionToggle } from "./MotionToggle";
import { SoundToggle } from "./SoundToggle";

/** A crossing seen from above: four kerb corners, and one arrow going through. */
function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0" fill="none">
      <path
        d="M1 6.5h5.5V1M13.5 1v5.5H19M19 13.5h-5.5V19M6.5 19v-5.5H1"
        stroke="var(--color-kerb)"
        strokeWidth="1.5"
      />
      <path d="M10 16V5M7 8l3-3 3 3" stroke="var(--color-accent)" strokeWidth="1.5" />
    </svg>
  );
}

const NAV_LINK =
  "inline-flex min-h-11 items-center px-2 font-display text-label text-ink-body uppercase transition-colors duration-150 ease-house hover:text-ink aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_-2px_0_var(--color-accent)] sm:px-2.5 xl:min-h-[3.4375rem]";

/**
 * The bar at the top of every page: the way home, the corner the reader is at,
 * the site links, and the motion and sound switches.
 *
 * Small screens get two rows (where you are, then what you can do). From the
 * xl breakpoint the rows merge into one. The order on screen is always the
 * order in the document, so the keyboard and a screen reader move the way the
 * eye does.
 */
export function ChromeBar({ route }: { route: Route }) {
  const current = routeCorner(route);
  const { judge, lastCorner } = useJudgeRoom(current);
  const corner = current ?? (route.name === "proof" || route.name === "about" ? lastCorner : null);
  return (
    <header className="relative border-b border-line">
      <div className="px-inset xl:flex xl:min-h-[3.4375rem] xl:items-stretch xl:gap-8">
        <div className="flex min-h-14 items-center gap-3 sm:gap-4 xl:contents">
          <Link
            to={paths.home()}
            current={route.name === "home"}
            aria-label="Sorry Wave, home"
            className="-ml-1 inline-flex min-h-11 shrink-0 items-center gap-2.5 px-1 font-display text-[0.8125rem] leading-[1.15] font-semibold tracking-[0.16em] text-ink uppercase xl:self-center"
          >
            <Mark />
            <span className="max-sm:w-min">Sorry Wave</span>
          </Link>

          {corner && (
            <p
              data-testid="corner-label"
              className="min-w-0 flex-1 border-l border-line pt-3 pl-3 font-display text-label text-balance uppercase max-sm:tracking-[0.1em] sm:py-1 sm:pl-4 xl:flex xl:items-center xl:gap-[0.5em] xl:py-0 xl:pl-8"
            >
              <span className="text-ink-dim max-sm:block">That corner:</span>{" "}
              {/* A 44 px target. On a phone it grows up over the label line and
                  down to the row edge, so it never lies over the row below. */}
              <Link
                to={paths.corner(corner)}
                current={route.name === "corner"}
                className="-mt-4 inline-block min-h-11 pt-4 pb-3 text-ink underline-offset-4 hover:underline sm:-my-3.5 sm:py-3.5"
              >
                <CornerName corner={corner} cross="text-ink-dim" />
              </Link>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-line max-xl:-mx-inset max-xl:px-inset xl:contents">
          <nav aria-label="Site" className="-ml-2 flex items-center sm:-ml-2.5 xl:ml-auto">
            <Link to={paths.proof()} current={route.name === "proof"} className={NAV_LINK}>
              Proof
            </Link>
            <Link to={paths.about()} current={route.name === "about"} className={NAV_LINK}>
              About
            </Link>
          </nav>

          <div
            role="group"
            aria-label="Motion and sound"
            className="-mr-2 flex items-center sm:-mr-2.5 xl:border-l xl:border-line xl:pl-4"
          >
            <MotionToggle />
            <SoundToggle />
          </div>

          {/* The judge room follows the tab, even to an address typed without ?judge, so it
              says so on every page, and pressing it leaves. Below xl it takes its own line. */}
          {judge && (
            <button
              type="button"
              onClick={() => {
                leaveJudgeRoom();
                // A big screen shows the judge room by its address, so leave that page too.
                if (route.name === "room") navigate(paths.corner(route.corner), { replace: true });
              }}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-display text-label text-info uppercase transition-colors duration-150 ease-house hover:text-ink max-xl:basis-full max-xl:border-t max-xl:border-line xl:pl-2"
            >
              <span className="sr-only">Leave </span>
              Judge room
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
                className="size-3 shrink-0"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

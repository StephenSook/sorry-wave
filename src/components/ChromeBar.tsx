import { navigate } from "../routes/history";
import { Link } from "../routes/Link";
import { leaveJudgeRoom, useJudgeRoom } from "../routes/judgeRoom";
import { paths, routeCorner, type Route } from "../routes/match";
import { CornerName } from "./CornerName";
import { MotionToggle } from "./MotionToggle";
import { SoundToggle } from "./SoundToggle";

/**
 * The waving hand, the same file as the brand mark. A plain image, so its paths stay out of
 * the script bundle. The link around it carries the name.
 */
const MARK_SRC = `${import.meta.env.BASE_URL}brand/sorry-wave-mark.svg`;

function Mark() {
  return <img src={MARK_SRC} alt="" width={20} height={20} className="size-5 shrink-0" />;
}

const NAV_LINK =
  "inline-flex min-h-11 items-center px-1.5 font-display text-label text-ink-body uppercase transition-colors duration-150 ease-house hover:text-ink aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_-2px_0_var(--color-accent)] max-sm:tracking-[0.1em] sm:px-2.5 xl:min-h-[3.4375rem]";

/** Pages about the site, which keep a judge's way back to the last corner. */
const INFO_PAGES: ReadonlySet<Route["name"]> = new Set(["proof", "about", "privacy", "support"]);

/**
 * The bar at the top of every page: the way home, the corner the reader is at,
 * the site links, and the motion and sound switches.
 *
 * Middle widths get two rows (where you are, then what you can do). From the
 * xl breakpoint the rows merge into one. On a phone they merge too where the
 * page names its corner right below with a way back (the corner page and its
 * stories), so the bar leaves the corner out. Elsewhere (a room, and Proof and
 * About for a judge) the bar is the way back, so a phone keeps two rows. The
 * order on screen is always the order in the document, so the keyboard and a
 * screen reader move the way the eye does.
 */
export function ChromeBar({ route }: { route: Route }) {
  const current = routeCorner(route);
  const { judge, lastCorner } = useJudgeRoom(current);
  const corner = current ?? (INFO_PAGES.has(route.name) ? lastCorner : null);
  // One row on a phone, unless the bar is the only way back to the corner.
  const oneRow = corner === null || route.name === "corner" || route.name === "stories";
  const merge = oneRow ? " max-md:contents" : "";
  return (
    <header className="relative border-b border-line">
      <div
        className={`px-inset xl:flex xl:min-h-[3.4375rem] xl:items-stretch xl:gap-8${oneRow ? " max-md:flex max-md:min-h-14 max-md:flex-wrap max-md:items-center" : ""}`}
      >
        <div className={`flex min-h-14 items-center gap-3 sm:gap-4 xl:contents${merge}`}>
          <Link
            to={paths.home()}
            current={route.name === "home"}
            aria-label="Sorry Wave, home"
            className={`-ml-1 inline-flex min-h-11 shrink-0 items-center gap-2.5 px-1 font-display text-[0.8125rem] leading-[1.15] font-semibold tracking-[0.16em] text-ink uppercase xl:self-center${oneRow ? " max-md:mr-auto max-md:whitespace-nowrap max-md:gap-1.5 max-md:pr-1.5 max-md:text-[0.75rem] max-md:tracking-[0.08em]" : ""}`}
          >
            <Mark />
            {/* Beside the corner name on a phone, the name may take two lines. */}
            <span className={oneRow ? undefined : "max-sm:w-min"}>Sorry Wave</span>
          </Link>

          {corner && (
            <p
              data-testid="corner-label"
              className={`min-w-0 flex-1 border-l border-line pt-3 pl-3 font-display text-label text-balance uppercase max-sm:tracking-[0.1em] sm:py-1 sm:pl-4 xl:flex xl:items-center xl:gap-[0.5em] xl:py-0 xl:pl-8${oneRow ? " max-md:hidden" : ""}`}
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

        <div
          className={`flex flex-wrap items-center justify-between gap-x-2 border-t border-line max-xl:-mx-inset max-xl:px-inset xl:contents${merge}`}
        >
          {/* On its own row the first link's padding lines up with the edge. Beside the way
              home it keeps its margin, so the two targets never overlap. */}
          <nav
            aria-label="Site"
            className={`flex items-center xl:ml-auto ${oneRow ? "md:-ml-2.5" : "-ml-1.5 sm:-ml-2.5"}`}
          >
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

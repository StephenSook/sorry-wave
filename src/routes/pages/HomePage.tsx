import { useQuery } from "convex/react";
import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { Feedback } from "../../components/Feedback";
import { CornerName } from "../../components/CornerName";
import {
  HOME_CORNER_CAPTION,
  HOME_CORNER_FIGURE,
  HOME_CORNER_SQUARE,
} from "../../components/homeCornerLayout";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { HealthStatus, type Health } from "../../HealthStatus";
import { CAMPUS_CORNER, CORNER_SLUGS, cornerRegion, type CornerSlug } from "../corners";
import { JUDGE_ROOM_CORNER, judgeRoomPath } from "../judgeRoom";
import { Link } from "../Link";
import { paths } from "../match";

// The map and the live corner load after the page, never with the core page.
const NearestMap = lazy(() => import("../../components/NearestMap"));
const HomeCorner = lazy(() => import("../../components/HomeCorner"));
const HomeNotices = lazy(() =>
  import("../../components/HomeCorner").then((m) => ({ default: m.HomeNotices })),
);

/** A chunk that fails to load, or a query that throws, takes only its own part away. */
class PartBoundary extends Component<
  { children: ReactNode; failed: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    const { children, failed } = this.props;
    if (!this.state.failed) return children;
    return typeof failed === "string" ? <p className="text-body text-ink-dim">{failed}</p> : failed;
  }
}

/** Holds the live corner's place while its chunk loads. */
function CornerFrame() {
  return (
    <div aria-hidden="true" className={HOME_CORNER_FIGURE}>
      <div className={`aspect-square border border-line ${HOME_CORNER_SQUARE}`} />
      <div className={HOME_CORNER_CAPTION} />
    </div>
  );
}

function MapPicker() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center self-start font-display text-label text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline"
      >
        {open ? "Hide the map" : "Or pick a point on the map"}
      </button>
      {open ? (
        <PartBoundary failed="The map did not load.">
          <Suspense fallback={null}>
            <NearestMap />
          </Suspense>
        </PartBoundary>
      ) : null}
    </div>
  );
}

function TellLink({ corner }: { corner: CornerSlug }) {
  return (
    <Link
      to={paths.corner(corner)}
      className="inline-flex min-h-12 items-center self-start rounded-full border-2 border-accent bg-accent px-5 font-display text-button tracking-wider text-on-accent uppercase"
    >
      Tell yours
    </Link>
  );
}

/**
 * The main button. It opens the campus corner, or the Chicago one on a server that holds no
 * crash records for the campus: Georgia's rows never enter the repo, so a fresh clone has none.
 */
function TellYours() {
  const onFile = useQuery(api.corners.list);
  const campus = onFile === undefined || onFile.some(({ slug }) => slug === CAMPUS_CORNER);
  return <TellLink corner={campus ? CAMPUS_CORNER : JUDGE_ROOM_CORNER} />;
}

function Arrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="ml-auto size-5 shrink-0 text-ink-dim transition-[color,translate] duration-150 ease-house group-hover:translate-x-1 group-hover:text-accent group-focus-visible:text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d="M3 10h13M11.5 5.5 16 10l-4.5 4.5" />
    </svg>
  );
}

export function HomePage({ health }: { health: Health }) {
  return (
    <Page className="min-h-full justify-between gap-12">
      {/* A phone reads the live corner, then the title, then the list. A wide screen puts the
          title on the left and the live corner above the list on the right. */}
      <div className="grid gap-x-inset gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:grid-rows-[auto_1fr]">
        {health.kind !== "not-configured" ? (
          <div className="lg:col-start-2 lg:row-start-1">
            <PartBoundary failed="The live corner did not load.">
              <Suspense fallback={<CornerFrame />}>
                <HomeCorner corner={JUDGE_ROOM_CORNER} />
              </Suspense>
            </PartBoundary>
          </div>
        ) : null}
        <div className="flex flex-col gap-6 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-end">
          <span aria-hidden="true" className="h-0.5 w-inset bg-accent" />
          <PageHeading className="-ml-[0.04em] text-hero">
            <span className="block">Sorry</span> <span className="block">Wave</span>
          </PageHeading>
          <p className="max-w-[34ch] text-body text-balance text-ink-body">
            Nearly got hit crossing? Say what happened. Watch it land on the real corner, next to
            every crash on file.
          </p>
          {/* Without a backend the corner page only draws the streets: nowhere to tell. */}
          {health.kind !== "not-configured" ? (
            <>
              <PartBoundary failed={<TellLink corner={CAMPUS_CORNER} />}>
                <TellYours />
              </PartBoundary>
              <p className="text-micro text-ink-dim">
                Judging?{" "}
                <Link
                  to={judgeRoomPath()}
                  className="inline-flex min-h-6 items-center text-ink-body underline underline-offset-4 hover:text-ink"
                >
                  Open the Chicago judge room
                </Link>
                . Saving there adds 0 to the public count.
              </p>
            </>
          ) : null}
        </div>

        <nav
          aria-label="Corners"
          className="flex flex-col gap-4 lg:col-start-2 lg:row-start-2 lg:self-end"
        >
          <Eyebrow>Pick a corner</Eyebrow>
          {/* A size container: the longest single word ("Connector") with the tag and the arrow
              beside it needs about 13.7rem. In a narrower list, as on a 320 px phone with a 20 px
              browser font, the tag takes its own line instead of pushing the page sideways. */}
          <ul className="@container border-b border-line">
            {CORNER_SLUGS.map((corner) => (
              <li key={corner} className="border-t border-line">
                <Link
                  to={paths.corner(corner)}
                  className="group flex min-h-16 items-center gap-4 py-3 font-display text-[1.0625rem] leading-snug font-light tracking-[0.12em] text-ink uppercase sm:text-xl @max-[14rem]:grid @max-[14rem]:grid-cols-[minmax(0,1fr)_auto] @max-[14rem]:gap-y-2"
                >
                  <span
                    aria-hidden="true"
                    className="grid h-7 w-12 shrink-0 place-items-center border border-line text-label text-ink-dim @max-[14rem]:col-span-full"
                  >
                    {cornerRegion(corner)}
                  </span>
                  <span className="text-balance">
                    <CornerName corner={corner} />
                  </span>
                  <Arrow />
                </Link>
              </li>
            ))}
          </ul>
          {health.kind !== "not-configured" ? <MapPicker /> : null}
        </nav>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-t border-line pt-4">
        <HealthStatus health={health} />
        <Feedback />
        <div className="flex flex-wrap gap-x-8">
          {(
            [
              ["Privacy", paths.privacy()],
              ["Support", paths.support()],
              ["For judges", paths.judges()],
            ] as const
          ).map(([label, to]) => (
            <Link
              key={label}
              to={to}
              className="inline-flex min-h-11 items-center font-display text-label text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline"
            >
              {label}
            </Link>
          ))}
        </div>
      </div>
      {health.kind !== "not-configured" ? (
        <PartBoundary failed="The crash data's notice did not load.">
          <Suspense fallback={null}>
            <HomeNotices corner={JUDGE_ROOM_CORNER} />
          </Suspense>
        </PartBoundary>
      ) : null}
    </Page>
  );
}

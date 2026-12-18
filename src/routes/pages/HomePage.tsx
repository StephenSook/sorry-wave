import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Feedback } from "../../components/Feedback";
import { CornerName } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { HealthStatus, type Health } from "../../HealthStatus";
import { CORNER_SLUGS, cornerRegion } from "../corners";
import { Link } from "../Link";
import { paths } from "../match";

// The map and its drawing load only when someone opens it, never with the core page.
const NearestMap = lazy(() => import("../../components/NearestMap"));

/** A map chunk that fails to load, or a query that throws, takes only the map away. */
class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="text-body text-ink-dim">The map did not load.</p>
    ) : (
      this.props.children
    );
  }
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
        <MapBoundary>
          <Suspense fallback={null}>
            <NearestMap />
          </Suspense>
        </MapBoundary>
      ) : null}
    </div>
  );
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
    <Page className="min-h-full justify-between gap-12 lg:justify-end">
      <div className="grid items-end gap-x-inset gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-6">
          <span aria-hidden="true" className="h-0.5 w-inset bg-accent" />
          <PageHeading className="-ml-[0.04em] text-hero">
            <span className="block">Sorry</span> <span className="block">Wave</span>
          </PageHeading>
          <p className="max-w-[34ch] text-body text-balance text-ink-body">
            Tell how you almost got hit, and watch it land on the real corner, beside the crashes on
            record there.
          </p>
        </div>

        <nav aria-label="Corners" className="flex flex-col gap-4">
          <Eyebrow>Pick a corner</Eyebrow>
          <ul className="border-b border-line">
            {CORNER_SLUGS.map((corner) => (
              <li key={corner} className="border-t border-line">
                <Link
                  to={paths.corner(corner)}
                  className="group flex min-h-16 items-center gap-4 py-3 font-display text-[1.0625rem] leading-snug font-light tracking-[0.12em] text-ink uppercase sm:text-xl"
                >
                  <span
                    aria-hidden="true"
                    className="grid h-7 w-12 shrink-0 place-items-center border border-line text-label text-ink-dim"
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
        <Link
          to={paths.judges()}
          className="inline-flex min-h-11 items-center font-display text-label text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline"
        >
          For judges
        </Link>
      </div>
    </Page>
  );
}

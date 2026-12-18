import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { gsap } from "gsap";
import type { ArrowLandDetail, ArrowTakenBackDetail } from "../corner/useLandSignal";
import type { CornerSlug } from "../routes/corners";

const Machine = lazy(() => import("./TimeMachine"));
const visited = new Set<CornerSlug>();

function supported() {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

// A chunk load or context failure must never replace the rest of the page.
class ViewBoundary extends Component<{ children: ReactNode; fail: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.fail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function SeeTheYears({ corner }: { corner: CornerSlug }) {
  const [available, setAvailable] = useState(supported);
  const [open, setOpen] = useState(false);
  // `id` counts lands on this page, so each is a new selection even after one is cleared;
  // `arrow` names the landed arrow, so only its own take-back lets it go.
  const [land, setLand] = useState<{ key: string; id: number; arrow?: string }>();
  const lands = useRef(0);
  const fail = useCallback(() => setAvailable(false), []);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!available) return;
    let delay: gsap.core.Tween | undefined;
    let ready = Boolean(performance.getEntriesByName?.("bb:core-ready", "mark").length);
    let due = false;
    function reveal() {
      if (!ready || !due || visited.has(corner)) return;
      visited.add(corner);
      setOpen(true);
    }
    // The drawing publishes the settled movement, never story text.
    function landed(event: Event) {
      const detail = (event as CustomEvent<Partial<ArrowLandDetail>>).detail;
      if (detail?.slug !== corner || !detail.movementKey) return;
      lands.current += 1;
      setLand({ key: detail.movementKey, id: lands.current, arrow: detail.id });
      delay?.kill();
      delay = gsap.delayedCall(0.8, () => {
        due = true;
        reveal();
      });
    }
    const observer =
      typeof PerformanceObserver === "undefined"
        ? null
        : new PerformanceObserver((list) => {
            if (list.getEntriesByName("bb:core-ready").length) {
              ready = true;
              reveal();
            }
          });
    if (!ready) observer?.observe({ type: "mark", buffered: true });
    // A taken-back arrow is no longer selected, so the panel stops counting its matches.
    function takenBack(event: Event) {
      const detail = (event as CustomEvent<Partial<ArrowTakenBackDetail>>).detail;
      if (detail?.slug !== corner || !detail.id) return;
      setLand((last) => (last?.arrow === detail.id ? undefined : last));
    }
    window.addEventListener("bb:arrow-land", landed);
    window.addEventListener("bb:arrow-taken-back", takenBack);
    return () => {
      delay?.kill();
      observer?.disconnect();
      window.removeEventListener("bb:arrow-land", landed);
      window.removeEventListener("bb:arrow-taken-back", takenBack);
    };
  }, [corner, available]);

  useEffect(() => {
    if (open) button.current?.scrollIntoView?.({ block: "start" });
  }, [open]);

  return (
    <section aria-label="Crash history" className="min-w-0">
      <button
        type="button"
        ref={button}
        aria-expanded={available && open}
        disabled={!available}
        onClick={() => {
          visited.add(corner);
          setOpen(!open);
        }}
        className={
          "inline-flex min-h-11 items-center gap-3 border border-line bg-panel px-5 font-display text-button uppercase hover:border-accent disabled:text-ink-dim " +
          (open ? "text-ink-dim" : "text-accent")
        }
      >
        <svg
          aria-hidden="true"
          width="21"
          height="21"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        >
          <path d="M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5" />
        </svg>
        {!available
          ? "See the years (view unavailable)"
          : open
            ? "Hide the years"
            : "See the years"}
      </button>
      {available && open && (
        <ViewBoundary fail={fail}>
          <Suspense fallback={<p role="status">Loading the years...</p>}>
            <Machine corner={corner} land={land} fail={fail} />
          </Suspense>
        </ViewBoundary>
      )}
    </section>
  );
}

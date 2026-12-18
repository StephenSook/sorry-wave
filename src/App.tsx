import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { ChromeBar } from "./components/ChromeBar";
import type { Health } from "./HealthStatus";
import { useJudgeMode } from "./routes/judgeRoom";
import { RouteView } from "./routes/RouteView";
import { useRoute } from "./routes/useRoute";

/** The frame every page shares: skip link, backdrop, header and the main region. */
function Shell({ health }: { health: Health }) {
  const route = useRoute();
  // Leaving the judge room on a plain address changes no route, yet every judge link must drop
  // its ?judge: render the page again when the mode changes.
  useJudgeMode();
  return (
    <div className="relative isolate grid min-h-dvh grid-rows-[auto_minmax(0,1fr)]">
      <a
        href="#main"
        className="absolute top-2 left-2 z-20 -translate-y-[200%] bg-accent px-4 py-4 font-display text-button text-on-accent uppercase focus:translate-y-0"
      >
        Skip to content
      </a>
      <div
        aria-hidden="true"
        className="grid-backdrop pointer-events-none absolute inset-0 -z-10"
      />
      <ChromeBar route={route} />
      <main id="main" tabIndex={-1} className="outline-none">
        <RouteView route={route} health={health} />
      </main>
    </div>
  );
}

/** Live backend status from the Convex `health.status` query. */
export function ConnectedApp() {
  const status = useQuery(api.health.status);
  return <Shell health={status?.ok ? { kind: "ok" } : { kind: "connecting" }} />;
}

/** Shown when the build has no Convex URL, instead of crashing. */
export function UnconfiguredApp() {
  return <Shell health={{ kind: "not-configured" }} />;
}

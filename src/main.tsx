import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache";
import * as Sentry from "@sentry/react";
import { api } from "../convex/_generated/api";
import { setTimingWriter } from "./speech/trace";
import { initSentry } from "./sentry";
import { ConnectedApp, UnconfiguredApp } from "./App";
import { PILE_CACHE_MS } from "./corner/usePile";
import "./index.css";

// The crash report built in R is a static page at /stats/report.html. A bare /stats, typed or
// guessed, opens it instead of the 404 page, and the app does not start.
if (/^\/stats\/?$/.test(window.location.pathname)) window.location.replace("/stats/report.html");
else start();

function start() {
  initSentry();

  const container = document.getElementById("root");
  if (!container) {
    throw new Error("Missing #root element in index.html");
  }

  const root = createRoot(container, {
    // React 19 error hooks. They send nothing unless Sentry was started.
    onUncaughtError: Sentry.reactErrorHandler(),
    onCaughtError: Sentry.reactErrorHandler(),
    onRecoverableError: Sentry.reactErrorHandler(),
  });

  const convexUrl = import.meta.env.VITE_CONVEX_URL;
  const client = convexUrl ? new ConvexReactClient(convexUrl) : undefined;
  if (client) {
    setTimingWriter((sample) => {
      // Offline or over quota: telemetry must never interrupt a voice session.
      void client.mutation(api.timings.record, sample).catch(() => {});
    });
  }

  root.render(
    <StrictMode>
      <Sentry.ErrorBoundary fallback={<p className="p-6">Something went wrong.</p>}>
        {client ? (
          <ConvexProvider client={client}>
            {/* Keeps a corner's pile subscribed between pages (src/corner/usePile.ts). */}
            <ConvexQueryCacheProvider expiration={PILE_CACHE_MS}>
              <ConnectedApp />
            </ConvexQueryCacheProvider>
          </ConvexProvider>
        ) : (
          <UnconfiguredApp />
        )}
      </Sentry.ErrorBoundary>
    </StrictMode>,
  );
}

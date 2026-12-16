import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import * as Sentry from "@sentry/react";
import { initSentry } from "./sentry";
import { ConnectedApp, UnconfiguredApp } from "./App";
import "./index.css";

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

root.render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<p className="p-6">Something went wrong.</p>}>
      {convexUrl ? (
        <ConvexProvider client={new ConvexReactClient(convexUrl)}>
          <ConnectedApp />
        </ConvexProvider>
      ) : (
        <UnconfiguredApp />
      )}
    </Sentry.ErrorBoundary>
  </StrictMode>,
);

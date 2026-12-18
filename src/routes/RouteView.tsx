import { Component, lazy, Suspense, type ReactNode } from "react";
import type { Health } from "../HealthStatus";
import { Page } from "../components/Page";
import { PageHeading } from "../components/PageHeading";
import type { Route } from "./match";
import { AboutPage } from "./pages/AboutPage";
import { CornerPage } from "./pages/CornerPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RoomPage } from "./pages/RoomPage";
import { StoriesPage } from "./pages/StoriesPage";

// /proof and its pinned eval files load only when someone opens it, which keeps them out of
// the core every other page waits for.
const Proof = lazy(() =>
  import("./pages/ProofPage").then(({ ConnectedProofPage, ProofPage }) => ({
    default: ({ connected }: { connected: boolean }) =>
      connected ? <ConnectedProofPage /> : <ProofPage summary={null} />,
  })),
);

const PROOF_FAILED_LINE = "The proof page did not load. Reload the page to try again.";

/** The heading and one line, the same frame the page shows while its own query loads. */
function ProofFrame({ line }: { line: string }) {
  return (
    <Page>
      <PageHeading>Proof</PageHeading>
      <p role="status">{line}</p>
    </Page>
  );
}

/** A failed download of the page says so under the heading, instead of the app-wide error. */
class ProofBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <ProofFrame line={PROOF_FAILED_LINE} /> : this.props.children;
  }
}

/** The page for a route. */
export function RouteView({ route, health }: { route: Route; health: Health }) {
  switch (route.name) {
    case "home":
      return <HomePage health={health} />;
    case "corner":
      return <CornerPage corner={route.corner} connected={health.kind !== "not-configured"} />;
    case "room":
      return (
        <RoomPage
          corner={route.corner}
          room={route.room}
          connected={health.kind !== "not-configured"}
        />
      );
    case "stories":
      return <StoriesPage corner={route.corner} connected={health.kind !== "not-configured"} />;
    case "proof":
      return (
        <ProofBoundary>
          <Suspense fallback={<ProofFrame line="Checking snapshots..." />}>
            <Proof connected={health.kind !== "not-configured"} />
          </Suspense>
        </ProofBoundary>
      );
    case "about":
      return <AboutPage connected={health.kind !== "not-configured"} />;
    case "not-found":
      return <NotFoundPage />;
  }
}

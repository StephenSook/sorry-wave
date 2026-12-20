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

// Text few visits open, kept out of the core the same way.
const PrivacyPage = lazy(() =>
  import("./pages/PrivacyPage").then(({ PrivacyPage }) => ({ default: PrivacyPage })),
);
const SupportPage = lazy(() =>
  import("./pages/SupportPage").then(({ SupportPage }) => ({ default: SupportPage })),
);

/** The heading and one line, the same frame the proof page shows while its own query loads. */
function PageFrame({ title, line }: { title: string; line: string }) {
  return (
    <Page>
      <PageHeading>{title}</PageHeading>
      <p role="status">{line}</p>
    </Page>
  );
}

/** A failed download of a page says so under its heading, instead of the app-wide error. */
class PageBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    const { title, children } = this.props;
    if (!this.state.failed) return children;
    const line = `The ${title.toLowerCase()} page did not load. Reload the page to try again.`;
    return <PageFrame title={title} line={line} />;
  }
}

/** A page in its own download, with its heading up while it loads or when it fails. */
function LazyPage({
  title,
  loading = "Loading...",
  children,
}: {
  title: string;
  loading?: string;
  children: ReactNode;
}) {
  return (
    <PageBoundary title={title}>
      <Suspense fallback={<PageFrame title={title} line={loading} />}>{children}</Suspense>
    </PageBoundary>
  );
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
        <LazyPage key="proof" title="Proof" loading="Checking snapshots...">
          <Proof connected={health.kind !== "not-configured"} />
        </LazyPage>
      );
    case "about":
      return <AboutPage connected={health.kind !== "not-configured"} />;
    case "privacy":
      return (
        <LazyPage key="privacy" title="Privacy">
          <PrivacyPage />
        </LazyPage>
      );
    case "support":
      return (
        <LazyPage key="support" title="Support">
          <SupportPage />
        </LazyPage>
      );
    case "not-found":
      return <NotFoundPage />;
  }
}

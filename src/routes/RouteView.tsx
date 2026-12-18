import type { Health } from "../HealthStatus";
import type { Route } from "./match";
import { AboutPage } from "./pages/AboutPage";
import { CornerPage } from "./pages/CornerPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ConnectedProofPage, ProofPage } from "./pages/ProofPage";
import { RoomPage } from "./pages/RoomPage";
import { StoriesPage } from "./pages/StoriesPage";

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
      return health.kind === "not-configured" ? (
        <ProofPage summary={null} />
      ) : (
        <ConnectedProofPage />
      );
    case "about":
      return <AboutPage connected={health.kind !== "not-configured"} />;
    case "not-found":
      return <NotFoundPage />;
  }
}

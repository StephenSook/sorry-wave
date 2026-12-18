import { Component, lazy, Suspense, type ReactNode } from "react";
import { CornerName } from "../../components/CornerName";
import { CornerStage } from "../../components/CornerStage";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import type { CornerSlug } from "../corners";

// The second screen, its arrow and the geometry kernel load after the page shell.
const RoomScreen = lazy(() =>
  import("../../components/RoomScreen").then((m) => ({ default: m.RoomScreen })),
);

/**
 * Catches a room query that throws (the backend failing, not a wrong room code: one that is no
 * room's id reads as a gone room), so the page keeps its streets and says the room did not
 * load. React still reports the error.
 */
class RoomBoundary extends Component<
  { corner: CornerSlug; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <CornerStage
        secondScreen
        corner={this.props.corner}
        pile={undefined}
        live={undefined}
        recordsFailed
        aside={<p className="text-body text-ink">This room did not load.</p>}
      />
    );
  }
}

/**
 * A room's second screen. `connected` is false when the build has no Convex URL: the streets
 * still draw, with no room.
 */
export function RoomPage({
  corner,
  room,
  connected,
}: {
  corner: CornerSlug;
  room: string;
  connected: boolean;
}) {
  return (
    <Page className="min-h-full lg:max-w-[120rem] lg:gap-5 lg:py-5">
      <PageHeading>
        <CornerName corner={corner} />
      </PageHeading>
      {connected ? (
        <RoomBoundary key={`${corner}/${room}`} corner={corner}>
          <Suspense
            fallback={
              <CornerStage secondScreen corner={corner} pile={undefined} live={undefined} />
            }
          >
            <RoomScreen corner={corner} room={room} />
          </Suspense>
        </RoomBoundary>
      ) : (
        <CornerStage secondScreen key={corner} corner={corner} pile={null} live={undefined} />
      )}
    </Page>
  );
}

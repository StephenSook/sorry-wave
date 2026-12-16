import { Component, lazy, Suspense, type ReactNode } from "react";
import { CornerName } from "../../components/CornerName";
import { CornerStage } from "../../components/CornerStage";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import type { CornerSlug } from "../corners";

// The second screen, its arrow and the geometry kernel load after the page shell.
const RoomScreen = lazy(() =>
  import("../../components/RoomScreen").then((m) => ({ default: m.RoomScreen })),
);

/**
 * Catches a room query that throws (a room code that is not a real room's id does), so the
 * page keeps its streets and says the room did not load. React still reports the error.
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
    <Page className="min-h-full">
      <div className="flex flex-col gap-3">
        <Eyebrow>
          <CornerName corner={corner} cross="text-ink-dim" />
        </Eyebrow>
        <PageHeading>Room</PageHeading>
        <p className="flex flex-wrap items-baseline gap-x-3 font-display text-label text-ink-dim uppercase">
          Room code
          <code
            data-testid="room-code"
            className="font-mono text-sm tracking-normal break-all text-ink normal-case"
          >
            {room}
          </code>
        </p>
      </div>
      {connected ? (
        <RoomBoundary key={`${corner}/${room}`} corner={corner}>
          <Suspense fallback={<CornerStage corner={corner} pile={undefined} live={undefined} />}>
            <RoomScreen corner={corner} room={room} />
          </Suspense>
        </RoomBoundary>
      ) : (
        <CornerStage key={corner} corner={corner} pile={null} live={undefined} />
      )}
    </Page>
  );
}

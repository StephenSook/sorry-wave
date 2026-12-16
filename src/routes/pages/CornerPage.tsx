import { useQuery } from "convex/react";
import { Component, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { CornerName } from "../../components/CornerName";
import { CornerStage } from "../../components/CornerStage";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { cornerRegion, type CornerSlug } from "../corners";
import { CornerNav } from "./CornerNav";

/**
 * Catches a records query that throws, so the page keeps its streets and says the records did
 * not load instead of losing the whole page. React still reports the error (main.tsx).
 */
class RecordsBoundary extends Component<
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
      <CornerStage corner={this.props.corner} pile={undefined} live={undefined} recordsFailed />
    );
  }
}

/** The drawing with its records and counts from Convex. */
function LiveCornerStage({ corner }: { corner: CornerSlug }) {
  const pile = useQuery(api.corners.pile, { slug: corner });
  const live = useQuery(api.corners.live, { slug: corner });
  return <CornerStage corner={corner} pile={pile} live={live} />;
}

/**
 * A corner's page. `connected` is false when the build has no Convex URL: the streets still
 * draw, with no records.
 */
export function CornerPage({ corner, connected }: { corner: CornerSlug; connected: boolean }) {
  return (
    <Page className="min-h-full">
      <div className="flex flex-col gap-3">
        <Eyebrow>{cornerRegion(corner)}</Eyebrow>
        <PageHeading>
          <CornerName corner={corner} />
        </PageHeading>
      </div>
      <CornerNav corner={corner} current="corner" />
      {connected ? (
        <RecordsBoundary key={corner} corner={corner}>
          <LiveCornerStage corner={corner} />
        </RecordsBoundary>
      ) : (
        <CornerStage key={corner} corner={corner} pile={null} live={undefined} />
      )}
    </Page>
  );
}

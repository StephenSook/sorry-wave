import { Component, type ReactNode } from "react";
import { CornerLoop } from "../../components/CornerLoop";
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

/** A judge room when the address asks for one (?judge): its accounts add 0 to the public count. */
function roomKind(): "public" | "judge" {
  return new URLSearchParams(window.location.search).has("judge") ? "judge" : "public";
}

/**
 * A corner's page. `connected` is false when the build has no Convex URL: the streets still
 * draw, with no records.
 */
export function CornerPage({ corner, connected }: { corner: CornerSlug; connected: boolean }) {
  const kind = roomKind();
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
        // Keyed on the kind too: a change of kind starts a fresh loop, so a draft (and its
        // consent) told for one room can never be saved into the other.
        <RecordsBoundary key={`${corner}:${kind}`} corner={corner}>
          <CornerLoop corner={corner} kind={kind} />
        </RecordsBoundary>
      ) : (
        <CornerStage key={corner} corner={corner} pile={null} live={undefined} />
      )}
    </Page>
  );
}

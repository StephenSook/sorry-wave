import { Component, type ReactNode } from "react";
import { CornerContext } from "../../components/CornerContext";
import { CornerLoop } from "../../components/CornerLoop";
import { CornerWork } from "../../components/CornerWork";
import { CornerName } from "../../components/CornerName";
import { CornerStage } from "../../components/CornerStage";
import { HereNow } from "../../components/HereNow";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { TableView } from "../../components/TableView";
import { TextItInstead } from "../../components/TextItInstead";
import { SeeTheYears } from "../../machine/SeeTheYears";
import { cornerRegion, type CornerSlug } from "../corners";
import { useJudgeRoom } from "../judgeRoom";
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

/**
 * A corner's page. `connected` is false when the build has no Convex URL: the streets still
 * draw, with no records.
 */
export function CornerPage({ corner, connected }: { corner: CornerSlug; connected: boolean }) {
  const { judge } = useJudgeRoom(corner);
  const kind = judge ? "judge" : "public";
  return (
    <Page className="min-h-full max-lg:gap-3 max-lg:pt-4 short-wide:grid short-wide:grid-cols-[44%_minmax(0,1fr)] short-wide:items-start short-wide:gap-x-5 short-wide:pt-2">
      <div className="flex flex-col gap-1 lg:gap-3">
        {/* "N here now" shares the eyebrow's line, so the drawing keeps its place. */}
        <div className="flex items-baseline justify-between gap-4">
          <Eyebrow>{cornerRegion(corner)}</Eyebrow>
          {connected ? <HereNow corner={corner} /> : null}
        </div>
        <PageHeading className="text-title max-lg:text-xl max-lg:tracking-wide">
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
      {connected ? <TextItInstead key={`text:${kind}`} kind={kind} /> : null}
      <CornerContext key={`context:${corner}`} corner={corner} />
      {/* Official agency pages about this corner, stored weekly; opening it loads the rows. */}
      {connected ? <CornerWork key={`work:${corner}`} corner={corner} /> : null}
      {/* The lazy 3D history: it loads only after the core page is ready (bb:core-ready). */}
      {connected ? <SeeTheYears key={corner} corner={corner} /> : null}
      <TableView corner={corner} />
    </Page>
  );
}

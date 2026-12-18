import { Component, lazy, Suspense, type ReactNode } from "react";
import { CornerName } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import type { CornerSlug } from "../corners";
import { CornerNav } from "./CornerNav";
import { Loading } from "./StoriesLoading";

// The list and its paged query load in their own chunk, off the core path.
const StoryList = lazy(() => import("./StoryList"));

/** A list that fails to load says so, and the rest of the page stays. */
class ListBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <p role="alert">The stories did not load. Reload the page to try again.</p>;
  }
}

/**
 * A corner's stories: the ones the people who told them chose to show, newest first.
 * `connected` is false when the build has no Convex URL, so there is nothing to list.
 */
export function StoriesPage({ corner, connected }: { corner: CornerSlug; connected: boolean }) {
  return (
    <Page>
      <div className="flex flex-col gap-3">
        <Eyebrow>
          <CornerName corner={corner} cross="text-ink-dim" />
        </Eyebrow>
        <PageHeading>Stories</PageHeading>
      </div>
      <CornerNav corner={corner} current="stories" />
      <p className="max-w-prose text-ink-body">
        A story shows here after the person who told it agrees to share it and the corner clerk
        publishes it. Each one shows the month, never the day, and none of the words.
      </p>
      {connected ? (
        <ListBoundary key={corner}>
          <Suspense fallback={<Loading />}>
            <StoryList corner={corner} />
          </Suspense>
        </ListBoundary>
      ) : (
        <p className="text-ink-dim">This build has no backend, so it has no stories to list.</p>
      )}
    </Page>
  );
}

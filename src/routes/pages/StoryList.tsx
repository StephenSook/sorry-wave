import { usePaginatedQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { api } from "../../../convex/_generated/api";
import type { CornerSlug } from "../corners";
import { Link } from "../Link";
import { paths } from "../match";
import { Loading } from "./StoriesLoading";
import { storyMonth, storySentence, STORIES_PER_PAGE, type Story } from "./storyWords";

const OUTLINE =
  "reticle inline-flex min-h-12 cursor-pointer items-center gap-3 self-start border border-line px-6 font-display text-button text-ink uppercase transition-colors duration-150 ease-house [--reticle:var(--color-accent)] hover:border-accent hover:text-accent disabled:cursor-default disabled:opacity-60";

/** The turn as a small arrow, drawn in the accent kept for a person's story. */
function TurnGlyph({ movement }: { movement: Story["movement"] }) {
  const path = {
    STRAIGHT: "M12 21V4M7 9l5-5 5 5",
    LEFT: "M15 21v-8a4 4 0 0 0-4-4H4M8 5 4 9l4 4",
    RIGHT: "M9 21v-8a4 4 0 0 1 4-4h7M16 5l4 4-4 4",
    U_TURN: "M8 21V10a4 4 0 0 1 8 0v7M12.5 13.5 16 17l3.5-3.5",
  }[movement];
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-8 shrink-0 fill-none stroke-accent stroke-2 [stroke-linecap:square]"
    >
      <path d={path} />
    </svg>
  );
}

function StoryItem({ corner, story }: { corner: CornerSlug; story: Story }) {
  return (
    <li
      className="flex gap-4 border-t border-line py-5 outline-none"
      data-story={story.id}
      tabIndex={-1}
    >
      <TurnGlyph movement={story.movement} />
      <div className="flex min-w-0 flex-col gap-2">
        <p className="font-display text-label text-ink-dim uppercase">
          Told in {storyMonth(story.monthBucket)}
        </p>
        <p className="text-ink">{storySentence(corner, story)}</p>
      </div>
    </li>
  );
}

/** A corner's published stories, newest first, a page at a time. */
export default function StoryList({ corner }: { corner: CornerSlug }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.stories.list,
    { cornerSlug: corner },
    { initialNumItems: STORIES_PER_PAGE },
  );
  const list = useRef<HTMLOListElement>(null);
  // Where focus goes once "Show more" brings stories in: the first new one.
  const firstNew = useRef<number | null>(null);
  const emptyButMore = results.length === 0 && status === "CanLoadMore";
  // A loaded range can empty out while older stories remain: read on rather than show nothing.
  useEffect(() => {
    if (emptyButMore) loadMore(STORIES_PER_PAGE);
  }, [emptyButMore, loadMore]);
  useEffect(() => {
    const at = firstNew.current;
    if (at === null || status === "LoadingMore") return;
    firstNew.current = null;
    list.current?.querySelectorAll<HTMLElement>("li")[Math.min(at, results.length - 1)]?.focus();
  }, [results.length, status]);
  if (status === "LoadingFirstPage" || emptyButMore) return <Loading />;
  if (results.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-ink">
          No stories are public here yet. When someone chooses to share theirs, it shows up here.
        </p>
        <Link to={paths.corner(corner)} className={OUTLINE}>
          Tell what happened
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {/* role="list": a list styled without markers loses its list role in Safari. */}
      <ol
        ref={list}
        role="list"
        aria-label="Stories, newest first"
        className="border-b border-line"
      >
        {results.map((story) => (
          <StoryItem key={story.id} corner={corner} story={story} />
        ))}
      </ol>
      <p aria-live="polite" className="sr-only">
        {status === "LoadingMore"
          ? "Loading more stories."
          : `${results.length} ${results.length === 1 ? "story" : "stories"} shown${status === "Exhausted" ? ", all of them" : ""}.`}
      </p>
      {status === "Exhausted" ? null : (
        // aria-disabled, not disabled: the button keeps focus while the next page loads.
        <button
          type="button"
          className={OUTLINE}
          aria-disabled={status === "LoadingMore" || undefined}
          onClick={() => {
            if (status === "LoadingMore") return;
            firstNew.current = results.length;
            loadMore(STORIES_PER_PAGE);
          }}
        >
          {status === "LoadingMore" ? "Loading..." : "Show more"}
        </button>
      )}
    </div>
  );
}

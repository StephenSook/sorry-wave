import { usePaginatedQuery } from "convex/react";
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
    <li className="flex gap-4 border-t border-line py-5" data-story={story.id}>
      <TurnGlyph movement={story.movement} />
      <div className="flex min-w-0 flex-col gap-2">
        <p className="font-display text-label text-ink-dim uppercase">
          {storyMonth(story.monthBucket)}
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
  if (status === "LoadingFirstPage") return <Loading />;
  // Only an exhausted list is empty: a loaded range can empty out while older stories remain.
  if (results.length === 0 && status === "Exhausted") {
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
      {results.length > 0 ? (
        <ol aria-label="Stories, newest first" className="border-b border-line">
          {results.map((story) => (
            <StoryItem key={story.id} corner={corner} story={story} />
          ))}
        </ol>
      ) : null}
      {status === "Exhausted" ? null : (
        <button
          type="button"
          className={OUTLINE}
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(STORIES_PER_PAGE)}
        >
          {status === "LoadingMore" ? "Loading..." : "Show more"}
        </button>
      )}
    </div>
  );
}

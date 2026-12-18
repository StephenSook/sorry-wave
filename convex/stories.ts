import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { cornerBySlug } from "./corners";
import { turnClass } from "./schema";

/** Most stories a new page asks for, whatever the caller asks for. */
export const STORIES_PAGE_MAX = 50;

/**
 * What the stories page gets for each story: the month it was told and the arrow the person
 * picked. Never the words, and never the other party: the grammar guesses that kind from nouns
 * ("someone" reads as a vehicle), and the person never confirmed it.
 */
const storyView = v.object({
  id: v.id("accounts"),
  /** "YYYY-MM": the month only. A finer time could identify a story. */
  monthBucket: v.string(),
  fromLeg: v.string(),
  movement: turnClass,
});

/**
 * A corner's published stories in the public room, newest first, a page at a time. Judge-room
 * stories, pending, held, private and removed ones are never read. An unknown corner has none.
 *
 * A new page asks for at most STORIES_PAGE_MAX. A loaded page keeps its range through Convex's
 * query journal and can grow past that as stories are published into it; usePaginatedQuery
 * splits a grown page by sending endCursor, so endCursor passes through. Every row it reads is
 * a published public story, which anyone can page through anyway.
 */
export const list = query({
  args: { cornerSlug: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(storyView),
  handler: async (ctx, { cornerSlug, paginationOpts }) => {
    const corner = await cornerBySlug(ctx, cornerSlug);
    if (corner === null) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db
      .query("accounts")
      .withIndex("by_corner_pile_status", (q) =>
        q.eq("cornerId", corner._id).eq("pile", "public").eq("status", "published"),
      )
      .order("desc")
      .paginate({
        cursor: paginationOpts.cursor,
        endCursor: paginationOpts.endCursor,
        numItems: Number.isFinite(paginationOpts.numItems)
          ? Math.max(1, Math.min(Math.floor(paginationOpts.numItems), STORIES_PAGE_MAX))
          : STORIES_PAGE_MAX,
      });
    return {
      ...result,
      page: result.page.map((a) => ({
        id: a._id,
        monthBucket: a.monthBucket,
        fromLeg: a.fromLeg,
        movement: a.movement,
      })),
    };
  },
});

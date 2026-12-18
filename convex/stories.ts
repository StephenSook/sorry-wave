import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { partyKind, turnClass } from "./schema";

/** Most stories a new page asks for, whatever the caller asks for. */
export const STORIES_PAGE_MAX = 50;

/**
 * What the stories page gets for each story. Never the words: the scrub keeps some days and
 * times of day ("on Monday at noon"), and this page promises the month only.
 */
const storyView = v.object({
  id: v.id("accounts"),
  /** "YYYY-MM": the month only. A finer time could identify a story. */
  monthBucket: v.string(),
  fromLeg: v.string(),
  movement: turnClass,
  otherParty: v.optional(partyKind),
});

/**
 * A corner's published stories in the public room, newest first, a page at a time. Judge-room
 * stories, pending, held, private and removed ones are never read. An unknown corner has none.
 *
 * A new page asks for at most STORIES_PAGE_MAX. A page the client has already loaded keeps its
 * range (endCursor) and can grow past that as stories are published into it: that is how
 * usePaginatedQuery keeps pages from gapping or overlapping. Every row it reads is a published
 * public story, which anyone can page through anyway.
 */
export const list = query({
  args: { cornerSlug: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(storyView),
  handler: async (ctx, { cornerSlug, paginationOpts }) => {
    const corner = await ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", cornerSlug))
      .unique();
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
        numItems: Math.max(1, Math.min(paginationOpts.numItems, STORIES_PAGE_MAX)),
      });
    return {
      ...result,
      page: result.page.map((a) => ({
        id: a._id,
        monthBucket: a.monthBucket,
        fromLeg: a.fromLeg,
        movement: a.movement,
        ...(a.otherParty === undefined ? {} : { otherParty: a.otherParty }),
      })),
    };
  },
});

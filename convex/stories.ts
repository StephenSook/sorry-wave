import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { partyKind, turnClass } from "./schema";

declare const process: { env: Record<string, string | undefined> };

/** Most stories one page of the list reads, whatever the caller asks for. */
export const STORIES_PAGE_MAX = 50;

/**
 * Exactly 1 shows a published story's kept words on the stories page. Any other value lists
 * the stories without words. The words were scrubbed by rule and checked by the person who
 * told the story, but no person reads them before they are published.
 */
function wordsShown(): boolean {
  return process.env.SW_STORY_WORDS === "1";
}

const storyView = v.object({
  id: v.id("accounts"),
  /** "YYYY-MM": the month only. A finer time could identify a story. */
  monthBucket: v.string(),
  fromLeg: v.string(),
  movement: turnClass,
  otherParty: v.optional(partyKind),
  wordsKept: v.optional(v.string()),
});

/**
 * A corner's published stories in the public room, newest first, a page at a time. Judge-room
 * stories, pending, held, private and removed ones are never read. Words are returned only
 * while SW_STORY_WORDS is 1 and the story's consent stores them. An unknown corner has none.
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
        ...paginationOpts,
        numItems: Math.max(1, Math.min(paginationOpts.numItems, STORIES_PAGE_MAX)),
      });
    const words = wordsShown();
    const page = await Promise.all(
      result.page.map(async (a) => {
        const given = words
          ? await ctx.db
              .query("consents")
              .withIndex("by_account", (q) => q.eq("accountId", a._id))
              .first()
          : null;
        const showWords = given?.storeWords === true && a.wordsKept !== undefined;
        return {
          id: a._id,
          monthBucket: a.monthBucket,
          fromLeg: a.fromLeg,
          movement: a.movement,
          ...(a.otherParty === undefined ? {} : { otherParty: a.otherParty }),
          ...(showWords ? { wordsKept: a.wordsKept } : {}),
        };
      }),
    );
    return { ...result, page };
  },
});

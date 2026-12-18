import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { cornerLexicon } from "./parse/corners";
import { scrub } from "./parse/scrub";

/** Accounts one call reads when the caller does not say. */
const BATCH = 100;

/**
 * Scrubs every saved account's kept words again with today's rules, one page of accounts a
 * call. Words saved before a rule existed (a weekday, a date, a time of day) lose what the rule
 * removes; words with nothing to remove are left alone, so a second run changes nothing. It runs
 * only by hand (`npx convex run wordsRescrub:batch`), never on a schedule. With dryRun it only
 * counts what it would change.
 */
export const batch = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    dryRun: v.boolean(),
    numItems: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    changed: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { cursor, dryRun, numItems }) => {
    const size = Math.max(1, Math.min(Math.floor(numItems ?? BATCH), BATCH));
    const page = await ctx.db.query("accounts").paginate({ cursor, numItems: size });
    const slugs = new Map<Id<"corners">, string | null>();
    let changed = 0;
    for (const account of page.page) {
      if (account.wordsKept === undefined) continue;
      if (!slugs.has(account.cornerId)) {
        slugs.set(account.cornerId, (await ctx.db.get("corners", account.cornerId))?.slug ?? null);
      }
      const slug = slugs.get(account.cornerId);
      if (!slug) throw new Error(`Account ${account._id} has no corner`);
      const kept = scrub(account.wordsKept, { corner: cornerLexicon(slug) }).kept;
      if (kept === account.wordsKept) continue;
      changed++;
      if (!dryRun) {
        await ctx.db.patch("accounts", account._id, {
          wordsKept: kept.trim() === "" ? undefined : kept,
        });
      }
    }
    return {
      scanned: page.page.length,
      changed,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

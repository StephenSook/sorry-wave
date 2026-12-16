import { v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { cornerLexicon } from "./parse/corners";
import { scrub } from "./parse/scrub";
import { clerkAction, clerkOutcome } from "./schema";

// Only the fields the clerk needs leave the database runtime. Kept words stay here.
export const story = internalQuery({
  args: { story: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("accounts", args.story);
    if (!id) return null;
    const row = await ctx.db.get("accounts", id);
    if (!row) return null;
    const corner = await ctx.db.get("corners", row.cornerId);
    if (!corner) return null;
    return {
      metadata: {
        accountId: id,
        slug: corner.slug,
        pile: row.pile,
        parseVersion: row.parseVersion,
      },
      status: row.status,
      scrubbed: row.clerkScrubbed === true,
      createdAt: row._creationTime,
    };
  },
});

async function scrubWords(ctx: MutationCtx, row: Doc<"accounts">) {
  if (!row.wordsKept) return;
  const corner = await ctx.db.get("corners", row.cornerId);
  if (!corner) throw new Error("Missing corner");
  const wordsKept = scrub(row.wordsKept, { corner: cornerLexicon(corner.slug) }).kept;
  await ctx.db.patch("accounts", row._id, { wordsKept });
}

// No words go to the Node action. Do not mark the scrub complete until the
// audit event has been accepted.
export const prepareScrub = internalMutation({
  args: { accountId: v.id("accounts") },
  returns: v.boolean(),
  handler: async (ctx, { accountId }) => {
    const row = await ctx.db.get("accounts", accountId);
    if (row?.status !== "pending") return false;
    await scrubWords(ctx, row);
    return true;
  },
});

// Keep pending distinct from the private "scrubbed" status. Check again after
// each network call: removing a story while the clerk runs always wins.
export const record = internalMutation({
  args: {
    accountId: v.union(v.id("accounts"), v.null()),
    action: clerkAction,
    idempotencyKey: v.string(),
    outcome: clerkOutcome,
    viaHttp: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const { viaHttp, ...event } = args;
    const { accountId, action, outcome } = event;
    let applied = true;
    if (accountId && action !== "story.publish_refused" && outcome !== "pending") {
      const row = await ctx.db.get("accounts", accountId);
      if (action === "story.taken_down") {
        if (row?.status !== "published") applied = false;
        else await ctx.db.patch("accounts", accountId, { status: "removed", wordsKept: undefined });
      } else if (row?.status !== "pending") applied = false;
      else if (action === "story.scrubbed") {
        // HTTP must leave the story untouched if WorkOS returns 503.
        if (viaHttp) await scrubWords(ctx, row);
        await ctx.db.patch("accounts", accountId, { clerkScrubbed: true });
      } else if (row.clerkScrubbed) {
        await ctx.db.patch("accounts", accountId, { status: "published" });
      } else applied = false;
    }
    await ctx.db.insert("clerkEvents", {
      ...event,
      at: Date.now(),
      outcome: applied ? outcome : "superseded",
    });
    return applied;
  },
});

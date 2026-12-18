import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, query, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { CLERK_RETRY_DELAYS, CLERK_STALE_MS, CLERK_SWEEP_BATCH } from "./limits";
import { cornerLexicon } from "./parse/corners";
import { scrubKept } from "./parse/scrub";
import { ownedRoom, refuse } from "./rooms";
import { clerkAction, clerkOutcome } from "./schema";

declare const process: { env: Record<string, string | undefined> };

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
  const kept = scrubKept(row.wordsKept, { corner: cornerLexicon(corner.slug) });
  await ctx.db.patch("accounts", row._id, { wordsKept: kept === "" ? undefined : kept });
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

export const status = query({
  args: { accountId: v.id("accounts"), keyHash: v.string() },
  returns: v.union(v.null(), v.literal("pending"), v.literal("scrubbed"), v.literal("published")),
  handler: async (ctx, { accountId, keyHash }) => {
    const row = await ctx.db.get("accounts", accountId);
    if (!row) refuse("NOT_FOUND");
    await ownedRoom(ctx, row.roomId, keyHash);
    if (row.status === "published") return row.status;
    if (row.status !== "pending") return null;
    if (!row.clerkScrubbed) return "pending" as const;
    const latest = await ctx.db
      .query("clerkEvents")
      .withIndex("by_account", (q) => q.eq("accountId", accountId))
      .order("desc")
      .first();
    if (latest?.action === "story.scrubbed" && latest.outcome !== "pending")
      return "scrubbed" as const;
    return "pending" as const;
  },
});

/** How the clerk checks its credential, so /proof can say which. Off is any other value. */
const clerkMode = (): "agent" | "workos" | "bypass" | "off" => {
  const mode = process.env.SW_CLERK_MODE;
  return mode === "agent" || mode === "workos" || mode === "bypass" ? mode : "off";
};

export const recent = query({
  args: {},
  returns: v.object({
    mode: v.union(v.literal("agent"), v.literal("workos"), v.literal("bypass"), v.literal("off")),
    pending: v.boolean(),
    // No time: with the public list of stories, an exact time could identify one.
    events: v.array(v.object({ action: clerkAction, outcome: clerkOutcome })),
  }),
  handler: async (ctx) => {
    const pending = await ctx.db
      .query("accounts")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .first();
    const events = await ctx.db.query("clerkEvents").order("desc").take(5);
    return {
      mode: clerkMode(),
      pending: pending !== null,
      events: events.map(({ action, outcome }) => ({ action, outcome })),
    };
  },
});

// A story whose save and every retry failed stays pending. Try it again, one
// attempt each (no new retry chain), least-retried first, so a story that keeps
// failing cannot hold back the others.
export const sweepPending = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - CLERK_STALE_MS;
    const stale = await ctx.db
      .query("accounts")
      .withIndex("by_status_sweeps", (q) => q.eq("status", "pending"))
      .filter((q) => q.lt(q.field("_creationTime"), cutoff))
      .take(CLERK_SWEEP_BATCH);
    for (const row of stale) {
      await ctx.db.patch("accounts", row._id, { clerkSweeps: (row.clerkSweeps ?? 0) + 1 });
      await ctx.scheduler.runAfter(0, internal.clerk.process, {
        accountId: row._id,
        attempt: CLERK_RETRY_DELAYS.length,
      });
    }
    return stale.length;
  },
});

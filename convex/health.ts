import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, query } from "./_generated/server";

const MAX_SOURCE_LENGTH = 64;

/** Public query the home page subscribes to. Reports that the backend answers. */
export const status = query({
  args: {},
  returns: v.object({
    ok: v.boolean(),
    lastCheckedAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => {
    const latest = await ctx.db
      .query("healthChecks")
      .withIndex("by_checkedAt")
      .order("desc")
      .first();
    return { ok: true, lastCheckedAt: latest?.checkedAt ?? null };
  },
});

/** Internal mutation: records one health check. Not callable from clients. */
export const record = internalMutation({
  args: { source: v.string() },
  returns: v.id("healthChecks"),
  handler: async (ctx, { source }) => {
    if (source.length === 0 || source.length > MAX_SOURCE_LENGTH) {
      throw new Error(`source must be 1 to ${MAX_SOURCE_LENGTH} characters`);
    }
    return await ctx.db.insert("healthChecks", {
      checkedAt: Date.now(),
      source,
    });
  },
});

/** Internal action stub: the place for outside calls later. Today it only records a check. */
export const ping = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.runMutation(internal.health.record, { source: "action" });
    return null;
  },
});

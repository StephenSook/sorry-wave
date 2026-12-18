// "N here now" on a corner page, on the Convex Presence component. A count of open tabs and
// nothing else: no names, no ids, no times. The presence room is the corner's public slug, never
// a storytelling room, so no room id, room key or presence token can leave the server.
// The budget against Convex Free is in convex/presenceRules.ts.
import { Presence } from "@convex-dev/presence";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { cornerBySlug } from "./corners";
import { rateLimiter } from "./limits";
import {
  HERE_NOW_LIMIT,
  PRESENCE_INTERVAL_MS,
  SWEEP_BATCH,
  isSessionId,
  presenceRoom,
} from "./presenceRules";

const presence = new Presence(components.presence);

/**
 * An open, visible corner page says it is still there. Returns only whether it counted: the
 * component's room and session tokens are dropped here and never reach the browser.
 */
export const heartbeat = mutation({
  args: { slug: v.string(), sessionId: v.string() },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, { slug, sessionId }) => {
    if (!isSessionId(sessionId)) return { ok: false };
    if ((await cornerBySlug(ctx, slug)) === null) return { ok: false };
    const { ok } = await rateLimiter.limit(ctx, "presenceDaily");
    if (!ok) return { ok: false };
    // Each tab is its own user, so a count is a count of open tabs.
    await presence.heartbeat(ctx, presenceRoom(slug), sessionId, sessionId, PRESENCE_INTERVAL_MS);
    return { ok: true };
  },
});

/** A tab closing or going hidden says goodbye, so the count drops at once. */
export const leave = mutation({
  args: { slug: v.string(), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, sessionId }) => {
    if (!isSessionId(sessionId)) return null;
    if ((await cornerBySlug(ctx, slug)) === null) return null;
    const room = presenceRoom(slug);
    // Only a tab that is in this corner's room; the component warns on any other.
    const rooms = await presence.listUser(ctx, sessionId, false, 8);
    if (!rooms.some((r) => r.roomId === room)) return null;
    await presence.removeRoomUser(ctx, room, sessionId);
    return null;
  },
});

/**
 * How many tabs have a corner open, counted up to HERE_NOW_LIMIT; `more` says the count stopped
 * there. Null for an unknown corner or one still in its first seed.
 */
export const hereNow = query({
  args: { slug: v.string() },
  returns: v.union(v.object({ count: v.number(), more: v.boolean() }), v.null()),
  handler: async (ctx, { slug }) => {
    if ((await cornerBySlug(ctx, slug)) === null) return null;
    const online = await presence.listRoom(ctx, presenceRoom(slug), true, HERE_NOW_LIMIT + 1);
    return { count: Math.min(online.length, HERE_NOW_LIMIT), more: online.length > HERE_NOW_LIMIT };
  },
});

/**
 * Clears the rows of tabs that left without saying goodbye. The component marks them offline
 * and keeps them; every tab is a new user, so without this they would pile up. One run clears at
 * most SWEEP_BATCH, then schedules the next run, until a run finds fewer. A corner with more open
 * tabs than it lists keeps its offline rows until fewer are open.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.object({ removed: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    let removed = 0;
    const corners = await ctx.db.query("corners").collect();
    for (const { slug } of corners) {
      const room = presenceRoom(slug);
      // Online rows come first, so ask for more than one batch to reach the offline ones.
      const rows = await presence.listRoom(ctx, room, false, SWEEP_BATCH * 2);
      for (const row of rows) {
        if (row.online) continue;
        if (removed === SWEEP_BATCH) {
          await ctx.scheduler.runAfter(0, internal.presence.sweep, {});
          return { removed, more: true };
        }
        await presence.removeRoomUser(ctx, room, row.userId);
        removed++;
      }
    }
    return { removed, more: false };
  },
});

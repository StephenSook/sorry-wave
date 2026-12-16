// Public reads for a corner. The page splits them in two on purpose: `pile` is the static
// crash history and changes only when the seed runs; `live` holds the counts that move while
// people tell their stories, so a new account never re-sends hundreds of records.
//
// An unknown slug gives null from `pile` and `live` (not an error), so the page can show
// "no such corner" without an error boundary.
//
// Counting: Convex has no count, so `live` reads the index ranges and counts in memory. A
// corner holds at most a few hundred records (674 at Atlantic x Flatbush), so that is cheap.
// When corners or accounts grow past a few thousand rows, @convex-dev/aggregate would replace
// the two loops marked below with O(log n) counts kept in step on every write.
import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { cornerFields, roomKind, roomLive, sourceKind, vehicle } from "./schema";

/**
 * The corner as the page sees it: its live fields only. `pending` is a snapshot the seed has
 * staged but not finished (convex/seed.ts), so it stays on the server.
 */
const { pending: stagedSnapshot, ...shownCornerFields } = cornerFields;
void stagedSnapshot;
const cornerView = v.object({
  _id: v.id("corners"),
  _creationTime: v.number(),
  ...shownCornerFields,
});

function shownCorner(corner: Doc<"corners">): Infer<typeof cornerView> {
  const { pending, ...shown } = corner;
  void pending;
  return shown;
}

/** A crash record as the page draws it: no source key, corner id or seed bookkeeping. */
const recordView = v.object({
  _id: v.id("records"),
  occurredAt: v.number(),
  x: v.number(),
  y: v.number(),
  collisionType: v.union(v.string(), v.null()),
  vehicles: v.array(vehicle),
  movementKey: v.optional(v.string()),
  pedBike: v.union(v.boolean(), v.null()),
});

/** A room as the page sees it. The key hash never leaves the server. */
const roomView = v.object({
  _id: v.id("rooms"),
  kind: roomKind,
  expiresAt: v.number(),
  live: v.union(roomLive, v.null()),
});

const cornerSummary = v.object({
  slug: v.string(),
  title: v.string(),
  city: v.string(),
  sourceKind,
  judgeDoor: v.boolean(),
  windowStart: v.string(),
  windowEnd: v.string(),
});

async function cornerBySlug(ctx: QueryCtx, slug: string) {
  return await ctx.db
    .query("corners")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
}

/** Every corner, ordered by slug. */
export const list = query({
  args: {},
  returns: v.array(cornerSummary),
  handler: async (ctx) => {
    const corners = await ctx.db.query("corners").withIndex("by_slug").collect();
    return corners.map((c) => ({
      slug: c.slug,
      title: c.title,
      city: c.city,
      sourceKind: c.sourceKind,
      judgeDoor: c.judgeDoor,
      windowStart: c.windowStart,
      windowEnd: c.windowEnd,
    }));
  },
});

/** The corner and its crash records, oldest first, removed records left out. Null for an unknown slug. */
export const pile = query({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.object({ corner: cornerView, records: v.array(recordView) })),
  handler: async (ctx, { slug }) => {
    const corner = await cornerBySlug(ctx, slug);
    if (corner === null) return null;
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", corner._id))
      .collect();
    return {
      corner: shownCorner(corner),
      records: records
        .filter((r) => !r.removed)
        .map((r) => ({
          _id: r._id,
          occurredAt: r.occurredAt,
          x: r.x,
          y: r.y,
          collisionType: r.collisionType,
          vehicles: r.vehicles,
          ...(r.movementKey === undefined ? {} : { movementKey: r.movementKey }),
          pedBike: r.pedBike,
        })),
    };
  },
});

/**
 * The counts that move while the corner is open, and the caller's room when `roomId` is given:
 * - recordsTotal: crash records not removed.
 * - neighboursPublic: published accounts in the public pile. Judge-room accounts sit in the
 *   judge pile, so they never add to it.
 * - latestMovement: only the movement of the newest published public account, for the trace.
 * - byMovement: crash records (not removed) per movementKey; records with no movementKey count
 *   only in recordsTotal.
 * - room: absent when no roomId is given; null when the room is gone or belongs to another
 *   corner.
 * Null for an unknown slug.
 */
const liveView = v.object({
  recordsTotal: v.number(),
  neighboursPublic: v.number(),
  latestMovement: v.optional(v.string()),
  byMovement: v.record(v.string(), v.number()),
  room: v.optional(v.union(roomView, v.null())),
});

export const live = query({
  args: { slug: v.string(), roomId: v.optional(v.id("rooms")) },
  returns: v.union(v.null(), liveView),
  handler: async (ctx, { slug, roomId }): Promise<Infer<typeof liveView> | null> => {
    const corner = await cornerBySlug(ctx, slug);
    if (corner === null) return null;

    // Aggregate candidate: records per corner and per movementKey.
    let recordsTotal = 0;
    const byMovement: Record<string, number> = {};
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_movement", (q) => q.eq("cornerId", corner._id))
      .collect();
    for (const r of records) {
      if (r.removed) continue;
      recordsTotal++;
      if (r.movementKey !== undefined)
        byMovement[r.movementKey] = (byMovement[r.movementKey] ?? 0) + 1;
    }

    // Aggregate candidate: published accounts in the corner's public pile.
    const publicPile = await ctx.db
      .query("accounts")
      .withIndex("by_corner_pile_leg_movement", (q) =>
        q.eq("cornerId", corner._id).eq("pile", "public"),
      )
      .collect();
    let neighboursPublic = 0;
    let latest: Doc<"accounts"> | undefined;
    for (const account of publicPile) {
      if (account.status !== "published") continue;
      neighboursPublic++;
      if (!latest || account._creationTime > latest._creationTime) latest = account;
    }

    const counts = {
      recordsTotal,
      neighboursPublic,
      byMovement,
      ...(latest ? { latestMovement: latest.movementKey } : {}),
    };
    if (roomId === undefined) return counts;
    const room = await ctx.db.get("rooms", roomId);
    if (room === null || room.cornerId !== corner._id) return { ...counts, room: null };
    return {
      ...counts,
      room: { _id: room._id, kind: room.kind, expiresAt: room.expiresAt, live: room.live ?? null },
    };
  },
});

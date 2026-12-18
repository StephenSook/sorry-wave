// Public reads for a corner. The page splits them in two on purpose: `pile` is the static
// crash history and changes only when the seed runs; `live` holds the counts that move while
// people tell their stories, so a new account never re-sends hundreds of records.
//
// An unknown slug gives null from `pile` and `live` (not an error), so the page can show
// "no such corner" without an error boundary. A corner whose first seed has not finished
// (`staging: true`, convex/seed.ts) counts as unknown everywhere: `list` leaves it out too.
//
// Counting: Convex has no count, so `live` reads the index ranges and counts in memory. A
// corner holds at most a few hundred records (674 at Atlantic x Flatbush), so that is cheap.
// When corners or accounts grow past a few thousand rows, @convex-dev/aggregate would replace
// the two loops marked below with O(log n) counts kept in step on every write.
//
// Georgia rows (source "gdot") are shown only while the deployment's SW_GDOT_PUBLIC env var is
// exactly "1". Any other value, or none, keeps them on the server: `pile` leaves them out and
// sets rowsHidden, and `live` still counts them, so the page can say how many there are.
import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { localDate, zoneOfCity } from "./localDate";
import { cornerLexicon } from "./parse/corners";
import { scrubKept } from "./parse/scrub";
import { cornerFields, roomKind, roomLive, sourceKind, vehicle } from "./schema";

// Convex functions read their deployment's environment variables through process.env.
// Declared here because the browser typecheck reaches this file through _generated/api.
declare const process: { env: Record<string, string | undefined> };

/** The Georgia kill switch. Fails closed: only the exact value "1" shows Georgia rows. */
function gdotRowsPublic(): boolean {
  return process.env.SW_GDOT_PUBLIC === "1";
}

/**
 * The corner as the page sees it: its live fields only. `pending` is a snapshot the seed has
 * staged but not finished, `staging` marks a corner's unfinished first seed, and `rowCount`
 * with `keysSha256` is the key list the seed binds a snapshot to (convex/seed.ts). All of them
 * are seed bookkeeping, so they stay on the server.
 */
const {
  pending: stagedSnapshot,
  staging: firstSeed,
  rowCount: boundCount,
  keysSha256: boundKeys,
  ...shownCornerFields
} = cornerFields;
void stagedSnapshot;
void firstSeed;
void boundCount;
void boundKeys;
const cornerView = v.object({
  _id: v.id("corners"),
  _creationTime: v.number(),
  ...shownCornerFields,
});

function shownCorner(corner: Doc<"corners">): Infer<typeof cornerView> {
  const { pending, staging, rowCount, keysSha256, ...shown } = corner;
  void pending;
  void staging;
  void rowCount;
  void keysSha256;
  return shown;
}

/**
 * True while a corner's first seed has not finished. Only the exact value true hides a corner:
 * corners stored before the field existed lack it, and they stay shown.
 */
function inFirstSeed(corner: Doc<"corners">): boolean {
  return corner.staging === true;
}

/**
 * An NYC or Chicago crash record as the page draws it: no source key, corner id or seed
 * bookkeeping, and its local date as text, never a time of day.
 */
const arrowsRecordView = v.object({
  _id: v.id("records"),
  date: v.string(),
  x: v.number(),
  y: v.number(),
  collisionType: v.union(v.string(), v.null()),
  vehicles: v.array(vehicle),
  movementKey: v.optional(v.string()),
  pedBike: v.union(v.boolean(), v.null()),
});

/**
 * A Georgia crash record: its point, its date and GDOT's own collision type, nothing else. No
 * vehicles, pedestrian flag, movement or source key leaves the server for a Georgia row.
 */
const dotsRecordView = v.object({
  _id: v.id("records"),
  date: v.string(),
  x: v.number(),
  y: v.number(),
  collisionType: v.union(v.string(), v.null()),
});

const recordView = v.union(arrowsRecordView, dotsRecordView);

/**
 * A room as anyone holding its id sees it: the arrow, the progress and the stamp, never the
 * words. The key hash never leaves the server, and neither does an exact time: no expiresAt
 * (it gives the minute the room opened) and no live updatedAt (it gives the minute an account
 * landed). The owner's rooms.current keeps all three; a judge room's words come from
 * judgeWords.
 */
const roomView = v.object({
  _id: v.id("rooms"),
  kind: roomKind,
  expired: v.boolean(),
  live: v.union(roomLive.omit("updatedAt", "clearGen", "words"), v.null()),
});

/** The live block without its words, write time or clear counter, for the room view. */
function shownLive(live: Infer<typeof roomLive>): Infer<typeof roomView>["live"] {
  const rest: Partial<Infer<typeof roomLive>> = { ...live };
  delete rest.words;
  delete rest.updatedAt;
  delete rest.clearGen;
  return rest as Infer<typeof roomView>["live"];
}

const cornerSummary = v.object({
  slug: v.string(),
  title: v.string(),
  city: v.string(),
  sourceKind,
  judgeDoor: v.boolean(),
  windowStart: v.string(),
  windowEnd: v.string(),
});

/** The corner the page may see, or null: an unknown slug or a corner still in its first seed. */
export async function cornerBySlug(ctx: QueryCtx, slug: string) {
  const corner = await ctx.db
    .query("corners")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
  return corner === null || inFirstSeed(corner) ? null : corner;
}

/** Every corner the page may see, ordered by slug. */
export const list = query({
  args: {},
  returns: v.array(cornerSummary),
  handler: async (ctx) => {
    const corners = await ctx.db.query("corners").withIndex("by_slug").collect();
    return corners
      .filter((c) => !inFirstSeed(c))
      .map((c) => ({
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

/**
 * The corner and its crash records, oldest first, removed records left out. Null for an unknown
 * slug. rowsHidden is true when the corner has Georgia rows that the SW_GDOT_PUBLIC switch keeps
 * on the server; corners.live still counts them.
 */
export const pile = query({
  args: { slug: v.string() },
  returns: v.union(
    v.null(),
    v.object({ corner: cornerView, records: v.array(recordView), rowsHidden: v.boolean() }),
  ),
  handler: async (ctx, { slug }) => {
    const corner = await cornerBySlug(ctx, slug);
    if (corner === null) return null;
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", corner._id))
      .collect();
    const shown = records.filter((r) => !r.removed);
    const zone = zoneOfCity(corner.city);
    const gdotPublic = gdotRowsPublic();
    const rowsHidden = !gdotPublic && shown.some((r) => r.source === "gdot");
    return {
      corner: shownCorner(corner),
      rowsHidden,
      records: shown
        .filter((r) => gdotPublic || r.source !== "gdot")
        .map((r) =>
          r.source === "gdot"
            ? {
                _id: r._id,
                date: localDate(r.occurredAt, zone),
                x: r.x,
                y: r.y,
                collisionType: r.collisionType,
              }
            : {
                _id: r._id,
                date: localDate(r.occurredAt, zone),
                x: r.x,
                y: r.y,
                collisionType: r.collisionType,
                vehicles: r.vehicles,
                ...(r.movementKey === undefined ? {} : { movementKey: r.movementKey }),
                pedBike: r.pedBike,
              },
        ),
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
 * - room: absent when no roomId is given; null when the room is gone, belongs to another
 *   corner, or the code is no room's id at all (roomFromAddress).
 * Null for an unknown slug.
 */
const liveView = v.object({
  recordsTotal: v.number(),
  neighboursPublic: v.number(),
  latestMovement: v.optional(v.string()),
  byMovement: v.record(v.string(), v.number()),
  room: v.optional(v.union(roomView, v.null())),
});

/**
 * The room a room code from the page's address names, or null. The code comes from the URL, so
 * it is plain text: a link cut short or mistyped is not a well-formed id, and reads as a gone
 * room instead of failing the query (which would show "did not load" and report an error).
 */
async function roomFromAddress(ctx: QueryCtx, roomId: string) {
  const id = ctx.db.normalizeId("rooms", roomId);
  return id === null ? null : await ctx.db.get("rooms", id);
}

export const live = query({
  args: { slug: v.string(), roomId: v.optional(v.string()) },
  returns: v.union(v.null(), liveView),
  handler: async (ctx, { slug, roomId }): Promise<Infer<typeof liveView> | null> => {
    const corner = await cornerBySlug(ctx, slug);
    if (corner === null) return null;

    // Aggregate candidate: records per corner and per movementKey. A Georgia (gdot) row counts
    // in the total but never under a movement, even if one were stored: the seed refuses a gdot
    // row with a vehicle or a movementKey (data/record-checks.mjs), and this holds regardless.
    let recordsTotal = 0;
    const byMovement: Record<string, number> = {};
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_movement", (q) => q.eq("cornerId", corner._id))
      .collect();
    for (const r of records) {
      if (r.removed) continue;
      recordsTotal++;
      if (r.source !== "gdot" && r.movementKey !== undefined)
        byMovement[r.movementKey] = (byMovement[r.movementKey] ?? 0) + 1;
    }

    // Aggregate candidate: published accounts in the corner's public pile.
    const publicPile = await ctx.db
      .query("accounts")
      .withIndex("by_corner_pile_status_leg_movement", (q) =>
        q.eq("cornerId", corner._id).eq("pile", "public").eq("status", "published"),
      )
      .collect();
    // The index already holds only published accounts in the public pile.
    const neighboursPublic = publicPile.length;
    let latest: Doc<"accounts"> | undefined;
    for (const account of publicPile) {
      if (!latest || account._creationTime > latest._creationTime) latest = account;
    }

    const counts = {
      recordsTotal,
      neighboursPublic,
      byMovement,
      ...(latest ? { latestMovement: latest.movementKey } : {}),
    };
    if (roomId === undefined) return counts;
    const room = await roomFromAddress(ctx, roomId);
    if (room === null || room.cornerId !== corner._id) return { ...counts, room: null };
    return {
      ...counts,
      room: {
        _id: room._id,
        kind: room.kind,
        expired: Date.now() >= room.expiresAt,
        live: room.live === undefined ? null : shownLive(room.live),
      },
    };
  },
});

/**
 * A judge room's live words, for its second screen: the judge's own session, told in front of
 * them. Null for any other room, an ended or gone room, or a room at another corner, so no one
 * reads a public room's words through it. The words are scrubbed again with today's rules.
 */
export const judgeWords = query({
  args: { slug: v.string(), roomId: v.string() },
  returns: v.union(v.null(), v.object({ words: v.string() })),
  handler: async (ctx, { slug, roomId }) => {
    const corner = await cornerBySlug(ctx, slug);
    if (corner === null) return null;
    const room = await roomFromAddress(ctx, roomId);
    if (room === null || room.cornerId !== corner._id || room.kind !== "judge") return null;
    if (Date.now() >= room.expiresAt || room.live === undefined) return null;
    return { words: scrubKept(room.live.words, { corner: cornerLexicon(corner.slug) }) };
  },
});

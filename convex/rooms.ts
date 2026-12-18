// Rooms: one person's session at a corner, and the second screen that watches it.
//
// A room belongs to one browser. The browser makes a random device key, keeps it, and sends
// only its SHA-256 (`keyHash`); the server stores that hash and never returns it. Every read
// and write that acts for the owner must present the same hash.
//
// The live block (`rooms.live`) is what a second screen draws while the person talks: the
// words so far, the approach leg and the turn the client has read, and, once accounts.add has
// saved an account, what it landed on. Anyone holding the room id sees the arrow through
// corners.live, never the words: they go back only to the owner (rooms.current, with the key)
// and, in a judge room, to its big screen (corners.judgeWords). The web sends a public room no
// words. They are scrubbed before they are written, and they are short-lived:
// cleared when the person stops or cancels (rooms.stop), when an account lands, when a voice
// session ends with no final turn (rooms.watchdog), LIVE_WORDS_MS after the last partial
// whatever happens (rooms.clearQuietWords), and when the room expires (rooms.expire).
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  type MutationCtx,
  type QueryCtx,
  query,
} from "./_generated/server";
import { cornerBySlug } from "./corners";
import { paused, rateLimiter } from "./limits";
import { cornerLexicon } from "./parse/corners";
import { scrubKept } from "./parse/scrub";
import { engine, roomKind, roomLive, turnClass } from "./schema";

/** A room takes writes for 24 hours after it opens. */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * The watchdog runs this long after a token mint. A token opens a session that lasts at most
 * 180 s (convex/speech.ts), so by then the session has closed one way or the other.
 */
export const WATCHDOG_DELAY_MS = 200_000;
/** About one write a second: a partial less than this after the last one is skipped. */
export const PUSH_MIN_GAP_MS = 500;
/**
 * Live words last this long after the last partial, then rooms.clearQuietWords clears them.
 * Partials newer than this also mean a session is still talking, so the watchdog waits.
 */
export const LIVE_WORDS_MS = 15_000;
/** Longest text a room or an account takes: well past 180 s of speech. */
export const MAX_TEXT_CHARS = 4000;

/** The SHA-256 of a device key: 64 lowercase hex characters. Anything else is refused. */
const KEY_HASH = /^[0-9a-f]{64}$/;

export type RefusalCode =
  | "PAUSED"
  | "BAD_KEY"
  | "BAD_INPUT"
  | "BAD_LEG"
  | "NO_CORNER"
  | "NO_ROOM"
  | "WRONG_KEY"
  | "EXPIRED"
  | "SLOW_DOWN"
  | "BUSY";

/** Refuses the call. The data carries a code the page can act on, never what was said. */
export function refuse(code: string, extra: Record<string, unknown> = {}): never {
  throw new ConvexError({ code, ...extra });
}

/** The room, when `keyHash` is its owner's. Refuses a missing room or another key. */
export async function ownedRoom(
  ctx: Pick<QueryCtx, "db">,
  roomId: Id<"rooms">,
  keyHash: string,
): Promise<Doc<"rooms">> {
  const room = await ctx.db.get("rooms", roomId);
  if (room === null) refuse("NO_ROOM");
  if (room.keyHash !== keyHash) refuse("WRONG_KEY");
  return room;
}

/** Partial pushes and account adds stop together. Cleanup still uses ownedRoom. */
export async function writableRoom(
  ctx: { db: MutationCtx["db"] },
  roomId: Id<"rooms">,
  keyHash: string,
): Promise<Doc<"rooms">> {
  if (paused()) refuse("PAUSED");
  const room = await ownedRoom(ctx, roomId, keyHash);
  if (Date.now() >= room.expiresAt) refuse("EXPIRED");
  return room;
}

/** Opens a room at a corner for this device. */
export const open = mutation({
  args: { cornerSlug: v.string(), keyHash: v.string(), kind: roomKind },
  returns: v.object({ roomId: v.id("rooms"), expiresAt: v.number() }),
  handler: async (ctx, { cornerSlug, keyHash, kind }) => {
    if (paused()) refuse("PAUSED");
    if (!KEY_HASH.test(keyHash)) refuse("BAD_KEY");
    // A corner still in its first seed is unknown here too, as on every page (corners.ts).
    const corner = await cornerBySlug(ctx, cornerSlug);
    if (corner === null) refuse("NO_CORNER");
    // This device's own limit first, then the site's bucket for this kind of room. A refusal
    // rolls the whole mutation back, so a device over its limit takes nothing from the
    // site's bucket. keyHash is chosen by the client (see roomOpenPerDevice in limits.ts).
    const mine = await rateLimiter.limit(ctx, "roomOpenPerDevice", { key: keyHash });
    if (!mine.ok) refuse("SLOW_DOWN", { retryAfterMs: Math.ceil(mine.retryAfter) });
    const site = await rateLimiter.limit(ctx, "roomOpenGlobal", { key: kind });
    if (!site.ok) refuse("BUSY", { retryAfterMs: Math.ceil(site.retryAfter) });

    const expiresAt = Date.now() + ROOM_TTL_MS;
    const roomId = await ctx.db.insert("rooms", { cornerId: corner._id, kind, keyHash, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.rooms.expire, { roomId });
    return { roomId, expiresAt };
  },
});

const currentView = v.object({
  _id: v.id("rooms"),
  cornerSlug: v.string(),
  kind: roomKind,
  expiresAt: v.number(),
  expired: v.boolean(),
  live: v.union(roomLive, v.null()),
});

/** The owner's view of the room, without its key hash. Null once the room is gone. */
export const current = query({
  args: { roomId: v.id("rooms"), keyHash: v.string() },
  returns: v.union(currentView, v.null()),
  handler: async (ctx, { roomId, keyHash }) => {
    const room = await ctx.db.get("rooms", roomId);
    if (room === null) return null;
    if (room.keyHash !== keyHash) refuse("WRONG_KEY");
    const corner = await ctx.db.get("corners", room.cornerId);
    if (corner === null) return null;
    return {
      _id: room._id,
      cornerSlug: corner.slug,
      kind: room.kind,
      expiresAt: room.expiresAt,
      expired: Date.now() >= room.expiresAt,
      live: room.live ?? null,
    };
  },
});

/**
 * Writes the words so far and what the client has read from them, for every screen on the
 * room. The words are scrubbed first (names, plates, phone numbers, times). They go back only
 * to the owner and, in a judge room, to its big screen. The leg and turn are the client's claim; accounts.add
 * re-parses the text and its own reading wins.
 */
export const pushPartial = mutation({
  args: {
    roomId: v.id("rooms"),
    keyHash: v.string(),
    words: v.string(),
    fromLeg: v.optional(v.string()),
    movement: v.optional(turnClass),
    progress: v.number(),
    engine,
  },
  returns: v.object({ written: v.boolean() }),
  handler: async (ctx, args) => {
    const room = await writableRoom(ctx, args.roomId, args.keyHash);
    if (
      !Number.isFinite(args.progress) ||
      args.progress < 0 ||
      args.progress > 1 ||
      args.words.length > MAX_TEXT_CHARS
    ) {
      refuse("BAD_INPUT");
    }
    const corner = await ctx.db.get("corners", room.cornerId);
    if (corner === null) refuse("NO_CORNER");
    if (args.fromLeg !== undefined && !corner.legs.some((l) => l.legId === args.fromLeg)) {
      refuse("BAD_LEG");
    }

    const now = Date.now();
    const last = room.live;
    // A partial right after a landed account or an ended session starts a new one: written.
    const talking = last !== undefined && last.landed === undefined && last.ended === undefined;
    if (talking && now - last.updatedAt < PUSH_MIN_GAP_MS) return { written: false };
    const words = scrubKept(args.words, { corner: cornerLexicon(corner.slug) });
    // Words appearing where none showed arm a new clear chain under a new counter, which retires
    // any older chain; while words show, the current chain has a check pending.
    let clearGen = last?.clearGen;
    if (words !== "" && (last === undefined || last.words === "")) {
      clearGen = (clearGen ?? 0) + 1;
      await ctx.scheduler.runAfter(LIVE_WORDS_MS, internal.rooms.clearQuietWords, {
        roomId: room._id,
        gen: clearGen,
      });
    }
    await ctx.db.patch("rooms", room._id, {
      live: {
        words,
        ...(args.fromLeg === undefined ? {} : { fromLeg: args.fromLeg }),
        ...(args.movement === undefined ? {} : { movement: args.movement }),
        progress: args.progress,
        engine: args.engine,
        updatedAt: now,
        ...(clearGen === undefined ? {} : { clearGen }),
      },
    });
    return { written: true };
  },
});

/**
 * Clears the live words once no partial has come for LIVE_WORDS_MS, keeping the leg and turn
 * for a save. While partials still come it checks again LIVE_WORDS_MS after the newest, so the
 * words never outlive the last partial by more than that. A job whose counter is not the
 * room's current clearGen belongs to an older chain and ends without scheduling anything.
 */
export const clearQuietWords = internalMutation({
  args: { roomId: v.id("rooms"), gen: v.number() },
  returns: v.null(),
  handler: async (ctx, { roomId, gen }) => {
    const room = await ctx.db.get("rooms", roomId);
    const live = room?.live;
    if (live === undefined || live.clearGen !== gen || live.words === "") return null;
    if (Date.now() - live.updatedAt < LIVE_WORDS_MS) {
      await ctx.scheduler.runAt(live.updatedAt + LIVE_WORDS_MS, internal.rooms.clearQuietWords, {
        roomId,
        gen,
      });
      return null;
    }
    await ctx.db.patch("rooms", roomId, { live: { ...live, words: "" } });
    return null;
  },
});

/**
 * The person stopped the session (to save it) or cancelled it. Clears the words at once.
 * STOPPED keeps the leg and turn the client read, for accounts.add; CANCELLED drops them.
 */
export const stop = mutation({
  args: {
    roomId: v.id("rooms"),
    keyHash: v.string(),
    reason: v.union(v.literal("STOPPED"), v.literal("CANCELLED")),
  },
  returns: v.null(),
  handler: async (ctx, { roomId, keyHash, reason }) => {
    const room = await ownedRoom(ctx, roomId, keyHash);
    const live = room.live;
    // A late stop can race with Save. Only an unfinished draft belongs to this session.
    if (live === undefined || live.landed !== undefined) return null;
    const keep = reason === "STOPPED";
    await ctx.db.patch("rooms", roomId, {
      live: {
        words: "",
        ...(keep && live.fromLeg !== undefined ? { fromLeg: live.fromLeg } : {}),
        ...(keep && live.movement !== undefined ? { movement: live.movement } : {}),
        progress: live.progress,
        engine: live.engine,
        updatedAt: Date.now(),
        ...(live.clearGen === undefined ? {} : { clearGen: live.clearGen }),
        ended: reason,
      },
    });
    return null;
  },
});

/**
 * Arms the watchdog for a voice session that a token mint just opened on this room. Called
 * by speech.claimMint in the same transaction as the mint.
 */
export async function scheduleWatchdog(
  ctx: Pick<MutationCtx, "scheduler">,
  roomId: Id<"rooms">,
  mintedAt: number,
): Promise<void> {
  await ctx.scheduler.runAfter(WATCHDOG_DELAY_MS, internal.rooms.watchdog, { roomId, mintedAt });
}

/**
 * Runs WATCHDOG_DELAY_MS after a mint. When no account landed after the mint, the session
 * closed with no final turn: the room is labelled, so every screen can say so, and its words
 * are cleared. While partials still come (one in the last LIVE_WORDS_MS) it checks again
 * LIVE_WORDS_MS after the newest, so it always ends with the room labelled or landed.
 */
export const watchdog = internalMutation({
  args: { roomId: v.id("rooms"), mintedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { roomId, mintedAt }) => {
    const room = await ctx.db.get("rooms", roomId);
    const now = Date.now();
    // An expired room is rooms.expire's: deleted, or kept with no live block.
    if (room === null || now >= room.expiresAt) return null;
    const live = room.live;
    if (live?.landed !== undefined && live.updatedAt >= mintedAt) return null;
    if (live !== undefined && live.landed === undefined && live.ended === undefined) {
      if (now - live.updatedAt < LIVE_WORDS_MS) {
        await ctx.scheduler.runAt(live.updatedAt + LIVE_WORDS_MS, internal.rooms.watchdog, {
          roomId,
          mintedAt,
        });
        return null;
      }
    }
    if (live?.ended !== undefined) return null;
    await ctx.db.patch("rooms", roomId, {
      live: {
        words: "",
        ...(live?.fromLeg === undefined ? {} : { fromLeg: live.fromLeg }),
        ...(live?.movement === undefined ? {} : { movement: live.movement }),
        progress: live?.progress ?? 0,
        engine: live?.engine ?? "voice",
        updatedAt: now,
        ...(live?.clearGen === undefined ? {} : { clearGen: live.clearGen }),
        ended: "NO_FINAL_TURN",
      },
    });
    return null;
  },
});

/**
 * Runs 24 hours after a room opens. A room with no account is deleted. A room that holds an
 * account is kept, with its live block cleared, because its key hash is how the owner proves
 * an account is theirs when they remove it.
 */
export const expire = internalMutation({
  args: { roomId: v.id("rooms") },
  returns: v.null(),
  handler: async (ctx, { roomId }) => {
    const room = await ctx.db.get("rooms", roomId);
    if (room === null) return null;
    const account = await ctx.db
      .query("accounts")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .first();
    if (account === null) {
      await ctx.db.delete("rooms", roomId);
    } else {
      await ctx.db.patch("rooms", roomId, { live: undefined });
    }
    return null;
  },
});

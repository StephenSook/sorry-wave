// Text it instead: seats on Photon's shared iMessage lines.
//
// A person types their number into the panel; optIn asks Photon to assign them a seat and
// returns the line to text. The number is held in memory for that one call: a seat row keeps
// only handleKey, an HMAC of it, and the Photon assignment id. Photon sends nothing to a number
// until that person texts the line, so asking with someone else's number messages no one. Seats
// with no text after 30 minutes, and every seat after 30 days, are released by the sweep; STOP
// releases at once.

import { Photon } from "@photon-ai/api/2026-07-01";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
} from "./_generated/server";
import {
  paused,
  PHOTON_HOLD_MS,
  PHOTON_PENDING_MS,
  PHOTON_SEAT_MS,
  PHOTON_SEATS,
  rateLimiter,
} from "./limits";
import { photonOn } from "./photon";
import { handleKey, normalizeHandle } from "./photonText";
import { roomKind } from "./schema";

const KEY_HASH = /^[0-9a-f]{64}$/;
/**
 * A Photon assignment no seat knows is left alone this long, so an opt-in still settling is
 * not mistaken for one whose answer was lost. After it, the sweep adopts or releases it.
 */
const ORPHAN_MS = 10 * 60 * 1000;
/** Most seats one sweep releases, and most assignments it reads from Photon. */
const SWEEP_BATCH = 100;
/** Most held words and drafts one sweep deletes; the next sweep takes the rest. */
const EXPIRE_BATCH = 500;

/** The Photon API client, or null when the deployment lacks its credentials. */
export function photonApi(): { client: Photon; projectId: string } | null {
  const apiKey = process.env.PHOTON_API_KEY;
  const projectId = process.env.PHOTON_PROJECT_ID;
  if (!apiKey || !projectId) return null;
  return { client: new Photon({ headers: { Authorization: `Bearer ${apiKey}` } }), projectId };
}

/** What may be logged about a failed Photon call: its type and HTTP status, never its text. */
export function failure(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const name = error instanceof Error ? error.name : "unknown";
  return typeof status === "number" ? `${name} ${status}` : name;
}

type Refusal = "OFF" | "PAUSED" | "BAD_NUMBER" | "SLOW_DOWN" | "BUSY" | "FULL" | "UPSTREAM";
type OptInResult = { ok: true; line: string } | { ok: false; reason: Refusal };
type ClaimResult =
  { ok: true; seatId: Id<"photonSeats">; assignmentId: string } | { ok: false; reason: Refusal };

const refusal = v.union(
  v.literal("OFF"),
  v.literal("PAUSED"),
  v.literal("BAD_NUMBER"),
  v.literal("SLOW_DOWN"),
  v.literal("BUSY"),
  v.literal("FULL"),
  v.literal("UPSTREAM"),
);

/** True when Photon answered with a 4xx: it refused, so nothing was created. */
function refused(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Asks for a seat and returns the line to text, and nothing else. Anyone can type a number, so
 * the answer is the same whether the seat is new or old, texted or not. The number itself is
 * never returned, stored or logged.
 */
export const optIn = action({
  args: { handle: v.string(), keyHash: v.string(), room: roomKind },
  returns: v.union(
    v.object({ ok: v.literal(true), line: v.string() }),
    v.object({ ok: v.literal(false), reason: refusal }),
  ),
  handler: async (ctx, args): Promise<OptInResult> => {
    if (!photonOn()) return { ok: false as const, reason: "OFF" as const };
    if (paused()) return { ok: false as const, reason: "PAUSED" as const };
    if (!KEY_HASH.test(args.keyHash)) throw new ConvexError("BAD_KEY");
    const handle = normalizeHandle(args.handle);
    if (handle === null) return { ok: false as const, reason: "BAD_NUMBER" as const };
    const api = photonApi();
    const secret = process.env.SW_PHOTON_HMAC_KEY;
    if (api === null || !secret) {
      console.error("photon optIn: not configured");
      return { ok: false as const, reason: "UPSTREAM" as const };
    }
    const key = await handleKey(handle, secret);
    const claim: ClaimResult = await ctx.runMutation(internal.photonSeats.claim, {
      keyHash: args.keyHash,
      handleKey: key,
      room: args.room,
    });
    if (!claim.ok) return { ok: false as const, reason: claim.reason };
    const assignments = api.client.projects.platforms.imessage.assignments;
    try {
      if (claim.assignmentId !== "") {
        const seat = await assignments.get({
          path: { projectId: api.projectId, assignmentId: claim.assignmentId },
        });
        if (seat.releasedAt === undefined) {
          return { ok: true as const, line: seat.assignedPhoneNumber };
        }
        // Released at Photon's end: record it, and the person can ask again.
        await ctx.runMutation(internal.photonSeats.markReleased, { seatId: claim.seatId });
        return { ok: false as const, reason: "BUSY" as const };
      }
      const seat = await assignments.create({
        path: { projectId: api.projectId },
        body: { handle },
        // The seat row's id: a retry of a create whose answer was lost sends the same key, so
        // Photon returns the first assignment instead of making a second.
        headers: { idempotencyKey: claim.seatId },
      });
      const kept: boolean = await ctx.runMutation(internal.photonSeats.settle, {
        seatId: claim.seatId,
        assignmentId: seat.id,
      });
      // The seat was removed while Photon answered: the sweep releases the assignment, so the
      // line is not handed out.
      if (!kept) return { ok: false as const, reason: "BUSY" as const };
      return { ok: true as const, line: seat.assignedPhoneNumber };
    } catch (error) {
      // A refusal created nothing, so the place is freed. Any other failure may have created
      // the assignment: the seat stays "creating", the next ask retries with the same key, and
      // the sweep adopts the assignment or lets the seat go (reconcile, expireHeld).
      if (claim.assignmentId === "" && refused(error))
        await ctx.runMutation(internal.photonSeats.drop, { seatId: claim.seatId });
      console.error(`photon optIn: ${failure(error)}`);
      return { ok: false as const, reason: "UPSTREAM" as const };
    }
  },
});

/** Seats a room has in use. */
async function seatsInUse(ctx: MutationCtx, room: "public" | "judge"): Promise<number> {
  let taken = 0;
  for (const state of ["creating", "pending", "active", "releasing"] as const) {
    taken += (
      await ctx.db
        .query("photonSeats")
        .withIndex("by_room_state", (q) => q.eq("room", room).eq("state", state))
        .collect()
    ).length;
  }
  return taken;
}

/**
 * Holds a place for one seat: the device's limit, then the person's existing seat if they have
 * one, then the room's seat cap, then the room's daily limit. A new seat starts as "creating".
 * An existing seat is returned as it is, whichever room or device asks: typing someone's
 * number is not proof of being them, so no ask from the site changes a seat or its thread.
 * The one exception is a "creating" seat whose earlier create got no answer: a retry renews
 * its 30 minutes, so the sweep cannot remove it while the retry is with Photon. The daily limit
 * is taken here, in the same transaction as the seat cap, so concurrent asks cannot pass it;
 * when Photon refuses the create, drop gives the slot back.
 */
export const claim = internalMutation({
  args: { keyHash: v.string(), handleKey: v.string(), room: roomKind },
  returns: v.union(
    v.object({ ok: v.literal(true), seatId: v.id("photonSeats"), assignmentId: v.string() }),
    v.object({ ok: v.literal(false), reason: refusal }),
  ),
  handler: async (ctx, { keyHash, handleKey: key, room }): Promise<ClaimResult> => {
    const mine = await rateLimiter.limit(ctx, "photonOptInPerDevice", { key: keyHash });
    if (!mine.ok) return { ok: false as const, reason: "SLOW_DOWN" as const };
    const existing = (
      await ctx.db
        .query("photonSeats")
        .withIndex("by_handleKey", (q) => q.eq("handleKey", key))
        .collect()
    )
      .filter((s) => s.state !== "released")
      .at(-1);
    if (existing?.state === "releasing") return { ok: false as const, reason: "BUSY" as const };
    if (existing) {
      if (existing.state === "creating")
        await ctx.db.patch("photonSeats", existing._id, { createdAt: Date.now() });
      return { ok: true as const, seatId: existing._id, assignmentId: existing.assignmentId };
    }
    if ((await seatsInUse(ctx, room)) >= PHOTON_SEATS[room])
      return { ok: false as const, reason: "FULL" as const };
    const daily = await rateLimiter.limit(ctx, "photonOptInDaily", { key: room });
    if (!daily.ok) return { ok: false as const, reason: "BUSY" as const };
    const seatId = await ctx.db.insert("photonSeats", {
      assignmentId: "",
      handleKey: key,
      room,
      state: "creating",
      createdAt: Date.now(),
    });
    return { ok: true as const, seatId, assignmentId: "" };
  },
});

/** Records a created assignment on its seat. A seat already texted from keeps its state. */
async function created(ctx: MutationCtx, seat: Doc<"photonSeats">, assignmentId: string) {
  await ctx.db.patch("photonSeats", seat._id, {
    assignmentId,
    ...(seat.state === "creating" ? { state: "pending" as const } : {}),
  });
}

/** Records the assignment. False when the seat is gone, so its line is not handed out. */
export const settle = internalMutation({
  args: { seatId: v.id("photonSeats"), assignmentId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { seatId, assignmentId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat === null || seat.state === "released") return false;
    await created(ctx, seat, assignmentId);
    return true;
  },
});

/**
 * Photon refused the create, so nothing exists there: the seat is removed and its daily slot
 * given back. Only optIn calls this, and only on a 4xx answer.
 */
export const drop = internalMutation({
  args: { seatId: v.id("photonSeats") },
  returns: v.null(),
  handler: async (ctx, { seatId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat?.state !== "creating") return null;
    await ctx.db.delete("photonSeats", seatId);
    await rateLimiter.credit(ctx, "photonOptInDaily", { key: seat.room });
    return null;
  },
});

export const markReleased = internalMutation({
  args: { seatId: v.id("photonSeats") },
  returns: v.null(),
  handler: async (ctx, { seatId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat && seat.state !== "released")
      await ctx.db.patch("photonSeats", seatId, { state: "released", releasedAt: Date.now() });
    return null;
  },
});

/** Whether a seat is due to expire now: never texted from in time, or past its 30 days. */
function expired(seat: Doc<"photonSeats">, now: number): boolean {
  if (seat.state === "pending" && seat.createdAt < now - PHOTON_PENDING_MS) return true;
  return (
    (seat.state === "pending" || seat.state === "active") && seat.createdAt < now - PHOTON_SEAT_MS
  );
}

/**
 * Claims one release, checking the seat again in the same transaction: an expiry release is
 * dropped if a first text made the seat active in the meantime; a STOP release, or a retry,
 * finds it already "releasing". Returns the assignment to release, "" for a seat that never
 * got one, or null when there is nothing to do.
 */
export const beginRelease = internalMutation({
  args: {
    seatId: v.id("photonSeats"),
    reason: v.union(v.literal("stop"), v.literal("expire")),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { seatId, reason }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat === null || seat.state === "released") return null;
    if (seat.state !== "releasing") {
      if (reason === "stop" || !expired(seat, Date.now())) return null;
      await ctx.db.patch("photonSeats", seatId, { state: "releasing" });
    }
    return seat.assignmentId;
  },
});

/**
 * Releases one seat at Photon, then marks it released here. A failed call leaves it
 * "releasing", and every sweep tries it again until Photon confirms.
 */
export const release = internalAction({
  args: {
    seatId: v.id("photonSeats"),
    reason: v.union(v.literal("stop"), v.literal("expire")),
  },
  returns: v.null(),
  handler: async (ctx, { seatId, reason }): Promise<null> => {
    const assignmentId: string | null = await ctx.runMutation(internal.photonSeats.beginRelease, {
      seatId,
      reason,
    });
    if (assignmentId === null) return null;
    if (assignmentId !== "") {
      const api = photonApi();
      if (api === null) {
        console.error("photon release: not configured");
        return null;
      }
      try {
        await api.client.projects.platforms.imessage.assignments.release({
          path: { projectId: api.projectId, assignmentId },
        });
      } catch (error) {
        console.error(`photon release: ${failure(error)}`);
        return null;
      }
    }
    await ctx.runMutation(internal.photonSeats.markReleased, { seatId });
    return null;
  },
});

/** Seats to release now: every "releasing" seat (a retry), and every expired one. */
export const due = internalQuery({
  args: { now: v.number() },
  returns: v.array(v.id("photonSeats")),
  handler: async (ctx, { now }) => {
    const ids = [];
    const releasing = await ctx.db
      .query("photonSeats")
      .withIndex("by_state_createdAt", (q) => q.eq("state", "releasing"))
      .take(SWEEP_BATCH);
    ids.push(...releasing.map((r) => r._id));
    for (const state of ["pending", "active"] as const) {
      const cutoff = now - (state === "pending" ? PHOTON_PENDING_MS : PHOTON_SEAT_MS);
      const rows = await ctx.db
        .query("photonSeats")
        .withIndex("by_state_createdAt", (q) => q.eq("state", state).lt("createdAt", cutoff))
        .take(SWEEP_BATCH);
      ids.push(...rows.map((r) => r._id));
    }
    return ids;
  },
});

/**
 * Deletes held words and drafts past their day, and frees seats whose create never got an
 * assignment within PHOTON_PENDING_MS. Reads only rows still holding words, in batches, so the
 * cost does not grow with history. Returns how many of each it removed.
 */
export const expireHeld = internalMutation({
  args: { now: v.number() },
  returns: v.object({ words: v.number(), drafts: v.number(), creating: v.number() }),
  handler: async (ctx, { now }) => {
    const rows = await ctx.db
      .query("photonMessages")
      .withIndex("by_wordsExpireAt", (q) => q.gt("wordsExpireAt", 0).lt("wordsExpireAt", now))
      .take(EXPIRE_BATCH);
    for (const row of rows) {
      await ctx.db.patch("photonMessages", row._id, { words: undefined, wordsExpireAt: undefined });
    }
    const threads = await ctx.db
      .query("photonThreads")
      .withIndex("by_draft_heldSince", (q) =>
        q.gt("draft.heldSince", 0).lt("draft.heldSince", now - PHOTON_HOLD_MS),
      )
      .take(EXPIRE_BATCH);
    // A held story ran out unsaved: the next YES is told to text it again (takeDraft "lost").
    for (const row of threads)
      await ctx.db.patch("photonThreads", row._id, { draft: undefined, lostAt: row.lostAt ?? now });
    const stale = await ctx.db
      .query("photonSeats")
      .withIndex("by_state_createdAt", (q) =>
        q.eq("state", "creating").lt("createdAt", now - PHOTON_PENDING_MS),
      )
      .take(SWEEP_BATCH);
    for (const row of stale) await ctx.db.delete("photonSeats", row._id);
    return { words: rows.length, drafts: threads.length, creating: stale.length };
  },
});

/**
 * Matches Photon's open assignments with the seats here. One a seat knows is left alone. One a
 * seat for the same person still lacks (its create's answer was lost, even if the person has
 * texted since) is recorded on that seat. Any other is released. Returns the ones to release.
 */
export const adopt = internalMutation({
  args: { found: v.array(v.object({ assignmentId: v.string(), handleKey: v.string() })) },
  returns: v.array(v.string()),
  handler: async (ctx, { found }) => {
    const orphans = [];
    for (const { assignmentId, handleKey: key } of found) {
      const known = await ctx.db
        .query("photonSeats")
        .withIndex("by_assignmentId", (q) => q.eq("assignmentId", assignmentId))
        .first();
      if (known !== null && known.state !== "released") continue;
      const waiting = (
        await ctx.db
          .query("photonSeats")
          .withIndex("by_handleKey", (q) => q.eq("handleKey", key))
          .collect()
      ).find((s) => s.assignmentId === "" && s.state !== "released" && s.state !== "releasing");
      if (waiting) {
        await created(ctx, waiting, assignmentId);
      } else {
        orphans.push(assignmentId);
      }
    }
    return orphans;
  },
});

/**
 * The sweep (convex/crons.ts). Runs even with the switch off, so nothing outlives it. Each
 * step runs on its own, so one failing does not stop the others.
 */
export const sweep = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const now = Date.now();
    try {
      await reconcile(ctx, now);
    } catch (error) {
      console.error(`photon sweep: reconcile ${failure(error)}`);
    }
    try {
      await ctx.runMutation(internal.photonSeats.expireHeld, { now });
    } catch (error) {
      console.error(`photon sweep: expire ${failure(error)}`);
    }
    const due: Id<"photonSeats">[] = await ctx.runQuery(internal.photonSeats.due, { now });
    for (const seatId of due) {
      await ctx.runAction(internal.photonSeats.release, { seatId, reason: "expire" });
    }
    return null;
  },
});

/**
 * Reads Photon's open assignments and adopts or releases any no seat here accounts for. Each
 * handle is turned into its HMAC in memory and never stored or logged.
 */
async function reconcile(ctx: ActionCtx, now: number): Promise<void> {
  const api = photonApi();
  const secret = process.env.SW_PHOTON_HMAC_KEY;
  if (api === null || !secret) return;
  const page = await api.client.projects.platforms.imessage.assignments.list({
    path: { projectId: api.projectId },
    query: { pageSize: SWEEP_BATCH },
  });
  const found = [];
  for (const a of page.assignments) {
    if (a.releasedAt !== undefined) continue;
    const created = Date.parse(a.createdAt);
    if (!Number.isFinite(created) || created > now - ORPHAN_MS) continue;
    const handle = normalizeHandle(a.handle) ?? a.handle.trim().toLowerCase();
    found.push({ assignmentId: a.id, handleKey: await handleKey(handle, secret) });
  }
  if (found.length === 0) return;
  const orphans: string[] = await ctx.runMutation(internal.photonSeats.adopt, { found });
  for (const assignmentId of orphans) {
    try {
      await api.client.projects.platforms.imessage.assignments.release({
        path: { projectId: api.projectId, assignmentId },
      });
    } catch (error) {
      console.error(`photon sweep: release ${failure(error)}`);
    }
  }
}

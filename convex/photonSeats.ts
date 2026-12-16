// Text it instead: seats on Photon's shared iMessage lines.
//
// A person types their number into the panel; optIn asks Photon to assign them a seat and
// returns the line to text. The number is held in memory for that one call: a seat row keeps
// only handleKey, an HMAC of it, and the Photon assignment id. Seats with no text after a day,
// and every seat after 30 days, are released by the hourly sweep; STOP releases at once.

import { Photon } from "@photon-ai/api/2026-07-01";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, internalQuery } from "./_generated/server";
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
/** A seat still "creating" after this long lost its action; the sweep removes it. */
const CREATING_MS = 10 * 60 * 1000;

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
type OptInResult = { ok: true; line: string; waiting: boolean } | { ok: false; reason: Refusal };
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

/**
 * Asks for a seat. Returns the line to text and whether Photon is still waiting for the first
 * text from that number. The number itself is never returned, stored or logged.
 */
export const optIn = action({
  args: { handle: v.string(), keyHash: v.string(), room: roomKind },
  returns: v.union(
    v.object({ ok: v.literal(true), line: v.string(), waiting: v.boolean() }),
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
          return {
            ok: true as const,
            line: seat.assignedPhoneNumber,
            waiting: seat.optIn.state !== "received",
          };
        }
        // Released at Photon's end: record it, and the person can ask again.
        await ctx.runMutation(internal.photonSeats.markReleased, { seatId: claim.seatId });
        return { ok: false as const, reason: "BUSY" as const };
      }
      const seat = await assignments.create({
        path: { projectId: api.projectId },
        body: { handle },
        // One key per seat row, so a retry of this call cannot take a second seat.
        headers: { idempotencyKey: claim.seatId },
      });
      await ctx.runMutation(internal.photonSeats.settle, {
        seatId: claim.seatId,
        assignmentId: seat.id,
      });
      return {
        ok: true as const,
        line: seat.assignedPhoneNumber,
        waiting: seat.optIn.state !== "received",
      };
    } catch (error) {
      if (claim.assignmentId === "")
        await ctx.runMutation(internal.photonSeats.drop, { seatId: claim.seatId });
      console.error(`photon optIn: ${failure(error)}`);
      return { ok: false as const, reason: "UPSTREAM" as const };
    }
  },
});

/**
 * Holds a place for one seat: the device's limit, then the person's existing seat if they have
 * one, then the site's daily limit and the room's seat cap. A new seat starts as "creating".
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
    const held = (
      await ctx.db
        .query("photonSeats")
        .withIndex("by_handleKey", (q) => q.eq("handleKey", key))
        .collect()
    ).filter((s) => s.state !== "released");
    const existing = held.at(-1);
    if (existing && existing.state !== "creating")
      return { ok: true as const, seatId: existing._id, assignmentId: existing.assignmentId };
    if (existing) return { ok: false as const, reason: "BUSY" as const };
    const daily = await rateLimiter.limit(ctx, "photonOptInDaily");
    if (!daily.ok) return { ok: false as const, reason: "BUSY" as const };
    let taken = 0;
    for (const state of ["creating", "pending", "active"] as const) {
      taken += (
        await ctx.db
          .query("photonSeats")
          .withIndex("by_room_state", (q) => q.eq("room", room).eq("state", state))
          .collect()
      ).length;
    }
    if (taken >= PHOTON_SEATS[room]) return { ok: false as const, reason: "FULL" as const };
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

export const settle = internalMutation({
  args: { seatId: v.id("photonSeats"), assignmentId: v.string() },
  returns: v.null(),
  handler: async (ctx, { seatId, assignmentId }) => {
    await ctx.db.patch("photonSeats", seatId, { assignmentId, state: "pending" });
    return null;
  },
});

export const drop = internalMutation({
  args: { seatId: v.id("photonSeats") },
  returns: v.null(),
  handler: async (ctx, { seatId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat?.state === "creating") await ctx.db.delete("photonSeats", seatId);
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

export const seat = internalQuery({
  args: { seatId: v.id("photonSeats") },
  handler: async (ctx, { seatId }) => await ctx.db.get("photonSeats", seatId),
});

/** Releases one seat at Photon, then here. A failed call leaves it for the next sweep. */
export const release = internalAction({
  args: { seatId: v.id("photonSeats") },
  returns: v.null(),
  handler: async (ctx, { seatId }): Promise<null> => {
    const row: Doc<"photonSeats"> | null = await ctx.runQuery(internal.photonSeats.seat, {
      seatId,
    });
    if (row === null || row.state === "released") return null;
    if (row.assignmentId !== "") {
      const api = photonApi();
      if (api === null) {
        console.error("photon release: not configured");
        return null;
      }
      try {
        await api.client.projects.platforms.imessage.assignments.release({
          path: { projectId: api.projectId, assignmentId: row.assignmentId },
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

/** Seats to release now: never texted from after a day, or any seat after 30 days. */
export const due = internalQuery({
  args: { now: v.number() },
  returns: v.array(v.id("photonSeats")),
  handler: async (ctx, { now }) => {
    const ids = [];
    for (const state of ["pending", "active"] as const) {
      const cutoff = now - (state === "pending" ? PHOTON_PENDING_MS : PHOTON_SEAT_MS);
      const rows = await ctx.db
        .query("photonSeats")
        .withIndex("by_state_createdAt", (q) => q.eq("state", state).lt("createdAt", cutoff))
        .collect();
      ids.push(...rows.map((r) => r._id));
    }
    return ids;
  },
});

/**
 * Deletes held words and drafts older than PHOTON_HOLD_MS, and seats whose create never
 * finished. Returns how many of each it removed.
 */
export const expireHeld = internalMutation({
  args: { now: v.number() },
  returns: v.object({ words: v.number(), drafts: v.number(), creating: v.number() }),
  handler: async (ctx, { now }) => {
    const cutoff = now - PHOTON_HOLD_MS;
    let words = 0;
    for (const row of await ctx.db
      .query("photonMessages")
      .withIndex("by_receivedAt", (q) => q.lt("receivedAt", cutoff))
      .collect()) {
      if (row.words !== undefined) {
        await ctx.db.patch("photonMessages", row._id, { words: undefined });
        words++;
      }
    }
    let drafts = 0;
    for (const row of await ctx.db
      .query("photonThreads")
      .withIndex("by_draft_updatedAt", (q) =>
        q.gt("draft.updatedAt", 0).lt("draft.updatedAt", cutoff),
      )
      .collect()) {
      await ctx.db.patch("photonThreads", row._id, { draft: undefined });
      drafts++;
    }
    let creating = 0;
    for (const row of await ctx.db
      .query("photonSeats")
      .withIndex("by_state_createdAt", (q) =>
        q.eq("state", "creating").lt("createdAt", now - CREATING_MS),
      )
      .collect()) {
      await ctx.db.delete("photonSeats", row._id);
      creating++;
    }
    return { words, drafts, creating };
  },
});

/** The hourly sweep (convex/crons.ts). Runs even with the switch off, so nothing outlives it. */
export const sweep = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const now = Date.now();
    await ctx.runMutation(internal.photonSeats.expireHeld, { now });
    const due: Id<"photonSeats">[] = await ctx.runQuery(internal.photonSeats.due, { now });
    for (const seatId of due) {
      await ctx.runAction(internal.photonSeats.release, { seatId });
    }
    return null;
  },
});

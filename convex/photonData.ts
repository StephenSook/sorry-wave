// Text it instead: every read and write of the photon* tables. Internal only: the webhook,
// the turn handler and the seat sweep call these. No argument or row holds a handle.

import { createFunctionHandle } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { getKernel } from "./kernel";
import { PHOTON_HOLD_MS, rateLimiter } from "./limits";
import { placeMovement } from "../src/kernel/place";
import type { Movement } from "./parse/grammar";

const messageKind = v.union(v.literal("text"), v.literal("voice"), v.literal("attachment"));

/**
 * One verified, cleaned message. A redelivery (Photon delivers at least once) is found by its
 * message id before anything is written, and changes nothing. A new one is stored with its
 * scrubbed words, ties its sender's seat to the space, and goes to the component's queue in
 * the same transaction, so a failure stores nothing and Photon's retry starts clean.
 */
export const receive = internalMutation({
  args: {
    messageId: v.string(),
    spaceId: v.string(),
    platform: v.string(),
    kind: messageKind,
    words: v.optional(v.string()),
    voiceAttachmentId: v.optional(v.string()),
    senderKey: v.string(),
    agentSenderId: v.optional(v.string()),
    spaceKind: v.optional(v.string()),
    stored: v.any(),
  },
  returns: v.object({ fresh: v.boolean() }),
  handler: async (ctx, args) => {
    const seen = await ctx.db
      .query("photonMessages")
      .withIndex("by_messageId", (q) => q.eq("messageId", args.messageId))
      .unique();
    if (seen !== null) return { fresh: false };

    await ctx.db.insert("photonMessages", {
      messageId: args.messageId,
      spaceId: args.spaceId,
      kind: args.kind,
      ...(args.words ? { words: args.words } : {}),
      ...(args.voiceAttachmentId ? { voiceAttachmentId: args.voiceAttachmentId } : {}),
      receivedAt: Date.now(),
    });

    // The newest seat this person holds that is not released.
    const seats = await ctx.db
      .query("photonSeats")
      .withIndex("by_handleKey", (q) => q.eq("handleKey", args.senderKey))
      .collect();
    const seat = seats.filter((s) => s.state !== "released").at(-1);
    if (seat && (seat.state === "pending" || seat.spaceId === undefined)) {
      await ctx.db.patch("photonSeats", seat._id, { state: "active", spaceId: args.spaceId });
    }
    const thread = await threadOf(ctx, args.spaceId);
    if (thread === null) {
      await ctx.db.insert("photonThreads", {
        spaceId: args.spaceId,
        room: seat?.room ?? "public",
        consentSent: false,
        published: 0,
      });
    }

    await ctx.runMutation(components.photon.inbound.enqueue, {
      spaceId: args.spaceId,
      messageId: args.messageId,
      platform: args.platform,
      message: args.stored,
      ...(args.agentSenderId ? { senderId: args.agentSenderId } : {}),
      ...(args.spaceKind ? { kind: args.spaceKind } : {}),
      triggersTurn: true,
      mode: "collapse",
      debounceMs: 0,
      onTurn: await createFunctionHandle(internal.photonTurn.respond),
    });
    return { fresh: true };
  },
});

async function threadOf(ctx: QueryCtx, spaceId: string) {
  return await ctx.db
    .query("photonThreads")
    .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
    .unique();
}

const draft = v.object({
  words: v.string(),
  step: v.union(v.literal("corner"), v.literal("leg"), v.literal("yes")),
  cornerSlug: v.optional(v.string()),
  fromLeg: v.optional(v.string()),
  legOptions: v.optional(v.array(v.string())),
  updatedAt: v.number(),
});

/** The thread and the held words of a turn's messages, oldest first. */
export const turnState = internalQuery({
  args: { spaceId: v.string(), messageIds: v.array(v.string()) },
  handler: async (ctx, { spaceId, messageIds }) => {
    const thread = await threadOf(ctx, spaceId);
    const messages = [];
    for (const messageId of messageIds) {
      const row = await ctx.db
        .query("photonMessages")
        .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
        .unique();
      if (row !== null && row.spaceId === spaceId) {
        messages.push({
          kind: row.kind,
          words: row.words ?? "",
          voiceAttachmentId: row.voiceAttachmentId,
        });
      }
    }
    const drafted =
      thread?.draft && Date.now() - thread.draft.updatedAt <= PHOTON_HOLD_MS ? thread.draft : null;
    return {
      room: thread?.room ?? ("public" as const),
      consentSent: thread?.consentSent ?? false,
      draft: drafted,
      messages,
    };
  },
});

/** Takes one reply from the thread's hourly budget. False once it is spent. */
export const takeReply = internalMutation({
  args: { spaceId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { spaceId }) => {
    return (await rateLimiter.limit(ctx, "photonReplies", { key: spaceId })).ok;
  },
});

/** Records the thread's step. `draft: null` clears the held words. */
export const saveThread = internalMutation({
  args: {
    spaceId: v.string(),
    consentSent: v.optional(v.boolean()),
    draft: v.optional(v.union(draft, v.null())),
    published: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { spaceId, consentSent, draft: next, published }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null) return null;
    await ctx.db.patch("photonThreads", thread._id, {
      ...(consentSent !== undefined ? { consentSent } : {}),
      ...(next !== undefined ? { draft: next ?? undefined } : {}),
      ...(published ? { published: thread.published + 1 } : {}),
    });
    return null;
  },
});

/**
 * The held draft, taken for publication: cleared in the same transaction, so two YES turns
 * cannot both publish it. Null when nothing is waiting for a YES.
 */
export const takeDraft = internalMutation({
  args: { spaceId: v.string() },
  returns: v.union(draft, v.null()),
  handler: async (ctx, { spaceId }) => {
    const thread = await threadOf(ctx, spaceId);
    const held = thread?.draft;
    if (!thread || !held || held.step !== "yes" || Date.now() - held.updatedAt > PHOTON_HOLD_MS)
      return null;
    await ctx.db.patch("photonThreads", thread._id, { draft: undefined });
    return held;
  },
});

/**
 * STOP: deletes the thread's held words at once and returns the seat to release. The seat
 * itself is released by photonSeats.release, which marks it released.
 */
export const forget = internalMutation({
  args: { spaceId: v.string() },
  returns: v.union(v.id("photonSeats"), v.null()),
  handler: async (ctx, { spaceId }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread) await ctx.db.patch("photonThreads", thread._id, { draft: undefined });
    const rows = await ctx.db
      .query("photonMessages")
      .withIndex("by_space_receivedAt", (q) => q.eq("spaceId", spaceId))
      .collect();
    for (const row of rows) {
      if (row.words !== undefined)
        await ctx.db.patch("photonMessages", row._id, { words: undefined });
    }
    const seat = await ctx.db
      .query("photonSeats")
      .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
      .collect();
    return seat.find((s) => s.state !== "released")?._id ?? null;
  },
});

/** Deletes the words of the messages a published draft came from. */
export const dropWords = internalMutation({
  args: { spaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId }) => {
    const rows = await ctx.db
      .query("photonMessages")
      .withIndex("by_space_receivedAt", (q) => q.eq("spaceId", spaceId))
      .collect();
    for (const row of rows) {
      if (row.words !== undefined)
        await ctx.db.patch("photonMessages", row._id, { words: undefined });
    }
    return null;
  },
});

/**
 * Where a reading lands at one corner: one approach, or the approaches it could come from.
 * The same kernel and legs accounts.add uses, so the thread asks only what add would refuse.
 */
export const place = internalQuery({
  args: { slug: v.string(), parsed: v.any() },
  returns: v.union(
    v.object({ status: v.literal("placed"), fromLeg: v.string() }),
    v.object({ status: v.literal("options"), options: v.array(v.string()) }),
    v.object({ status: v.literal("no_exit") }),
    v.object({ status: v.literal("no_corner") }),
  ),
  handler: async (ctx, { slug, parsed }) => {
    const corner = await ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (corner === null) return { status: "no_corner" as const };
    const { kernel } = await getKernel();
    const placement = placeMovement(kernel, corner.legs, parsed as Movement);
    if (placement.status === "no_exit") return { status: "no_exit" as const };
    if (placement.status === "placed")
      return { status: "placed" as const, fromLeg: placement.move.fromLeg };
    return {
      status: "options" as const,
      options: [...new Set(placement.options.map((o) => o.fromLeg))].sort(),
    };
  },
});

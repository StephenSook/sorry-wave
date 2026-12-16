// Text it instead: every read and write of the photon* tables. Internal only: the webhook,
// the turn handler and the seat sweep call these. No argument or row holds a handle.
//
// Turns can overlap: Photon collapses a burst into one turn, and a newer turn does not stop
// an older one already running. So each thread has a revision, raised by every message and by
// STOP. A turn reads it once, and every write that turn makes checks it is unchanged; a turn
// that lost the race writes nothing and sends nothing. The newer turn carries its messages.

import { createFunctionHandle } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getKernel } from "./kernel";
import { PHOTON_HOLD_MS, rateLimiter } from "./limits";
import { isStart } from "./photonText";
import { placeMovement } from "../src/kernel/place";
import type { Movement } from "./parse/grammar";

const messageKind = v.union(v.literal("text"), v.literal("voice"), v.literal("attachment"));

async function threadOf(ctx: QueryCtx, spaceId: string) {
  return await ctx.db
    .query("photonThreads")
    .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
    .unique();
}

/** The seat a sender holds that Photon still serves: not released, not being released. */
async function liveSeatOf(ctx: QueryCtx, handleKey: string) {
  const seats = await ctx.db
    .query("photonSeats")
    .withIndex("by_handleKey", (q) => q.eq("handleKey", handleKey))
    .collect();
  return seats.filter((s) => s.state !== "released" && s.state !== "releasing").at(-1) ?? null;
}

/** Deletes the held words of the given messages, or of every message in the space. */
async function dropWords(ctx: MutationCtx, spaceId: string, messageIds?: readonly string[]) {
  const only = messageIds ? new Set(messageIds) : null;
  const rows = await ctx.db
    .query("photonMessages")
    .withIndex("by_space_receivedAt", (q) => q.eq("spaceId", spaceId))
    .collect();
  for (const row of rows) {
    if (row.words === undefined && row.wordsExpireAt === undefined) continue;
    if (only && !only.has(row.messageId)) continue;
    await ctx.db.patch("photonMessages", row._id, { words: undefined, wordsExpireAt: undefined });
  }
}

/**
 * One verified, cleaned message. A redelivery (Photon delivers at least once) is found by its
 * message id before anything is written, and changes nothing. A new one is stored with its
 * scrubbed words, ties its sender's seat to the space, raises the thread's revision, and goes
 * to the component's queue in the same transaction, so a failure stores nothing and Photon's
 * retry starts clean.
 *
 * After STOP, no words are read. A text from someone who holds a seat again (asked for on the
 * site) gets a turn that only says how to restart; START restarts the thread and sends the
 * consent line again. A new seat alone restarts nothing, because anyone can type a number.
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
    agentSenderId: v.string(),
    spaceKind: v.optional(v.string()),
    stored: v.any(),
  },
  returns: v.object({ fresh: v.boolean(), read: v.boolean() }),
  handler: async (ctx, args) => {
    const seen = await ctx.db
      .query("photonMessages")
      .withIndex("by_messageId", (q) => q.eq("messageId", args.messageId))
      .unique();
    if (seen !== null) return { fresh: false, read: false };

    const seat = await liveSeatOf(ctx, args.senderKey);
    const thread = await threadOf(ctx, args.spaceId);
    const stopped = thread?.stopped === true;
    // Typed words count whatever the message kind: a voice note sent with typed STOP is a STOP.
    const restart = stopped && seat !== null && isStart(args.words ?? "");
    const read = !stopped;
    // Stopped, and no seat: nothing is answered.
    const answered = !(stopped && seat === null);
    const rev = (thread?.rev ?? 0) + 1;
    const now = Date.now();
    await ctx.db.insert("photonMessages", {
      messageId: args.messageId,
      spaceId: args.spaceId,
      kind: args.kind,
      ...(read && args.words ? { words: args.words, wordsExpireAt: now + PHOTON_HOLD_MS } : {}),
      ...(read && args.voiceAttachmentId ? { voiceAttachmentId: args.voiceAttachmentId } : {}),
      receivedAt: now,
      ...(answered ? { rev } : {}),
    });
    if (!answered) return { fresh: true, read: false };

    if (seat && (!stopped || restart) && (seat.state === "pending" || seat.spaceId === undefined)) {
      await ctx.db.patch("photonSeats", seat._id, { state: "active", spaceId: args.spaceId });
    }
    if (thread === null) {
      await ctx.db.insert("photonThreads", {
        spaceId: args.spaceId,
        room: seat?.room ?? "public",
        consentSent: false,
        rev,
        saved: 0,
      });
    } else {
      await ctx.db.patch("photonThreads", thread._id, {
        rev,
        // The room stays the one set by the first text: a seat asked for after STOP may come
        // from anyone who typed the number.
        ...(restart ? { stopped: undefined, consentSent: false, draft: undefined } : {}),
      });
    }

    await ctx.runMutation(components.photon.inbound.enqueue, {
      spaceId: args.spaceId,
      messageId: args.messageId,
      platform: args.platform,
      message: args.stored,
      senderId: args.agentSenderId,
      ...(args.spaceKind ? { kind: args.spaceKind } : {}),
      triggersTurn: true,
      mode: "collapse",
      debounceMs: 0,
      onTurn: await createFunctionHandle(internal.photonTurn.respond),
    });
    return { fresh: true, read };
  },
});

const draft = v.object({
  words: v.string(),
  step: v.union(v.literal("corner"), v.literal("leg"), v.literal("yes")),
  cornerSlug: v.optional(v.string()),
  fromLeg: v.optional(v.string()),
  legOptions: v.optional(v.array(v.string())),
  heldSince: v.number(),
});

function liveDraft(thread: Doc<"photonThreads"> | null, now: number) {
  const held = thread?.draft;
  return held && now - held.heldSince <= PHOTON_HOLD_MS ? held : null;
}

/**
 * The thread and the held words of a turn's messages, oldest first. `rev` is the revision the
 * turn's newest message raised, not the thread's: a message that arrived after the turn began
 * raises the thread past it, so commit and takeDraft refuse the turn's writes, and the newer
 * turn decides. `receivedAt` is when the oldest of the messages arrived, so a draft's day runs
 * from then. Words past their day are not read, even before the sweep deletes them.
 */
export const turnState = internalQuery({
  args: { spaceId: v.string(), messageIds: v.array(v.string()) },
  handler: async (ctx, { spaceId, messageIds }) => {
    const thread = await threadOf(ctx, spaceId);
    const now = Date.now();
    const messages = [];
    let rev = 0;
    let receivedAt = now;
    for (const messageId of messageIds) {
      const row = await ctx.db
        .query("photonMessages")
        .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
        .unique();
      if (row !== null && row.spaceId === spaceId) {
        const live = row.wordsExpireAt !== undefined && row.wordsExpireAt > now;
        messages.push({ kind: row.kind, words: live ? (row.words ?? "") : "" });
        rev = Math.max(rev, row.rev ?? 0);
        receivedAt = Math.min(receivedAt, row.receivedAt);
      }
    }
    return {
      rev,
      receivedAt,
      stopped: thread?.stopped === true,
      room: thread?.room ?? ("public" as const),
      consentSent: thread?.consentSent ?? false,
      draft: liveDraft(thread, Date.now()),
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

/**
 * Records a turn's outcome: the next draft (null clears it, absent leaves it), and deletes the
 * held words of the turn's messages, now that the draft holds what is kept. False, writing
 * nothing, when a newer message or STOP changed the thread since the turn read it.
 */
export const commit = internalMutation({
  args: {
    spaceId: v.string(),
    rev: v.number(),
    messageIds: v.array(v.string()),
    draft: v.optional(v.union(draft, v.null())),
  },
  returns: v.boolean(),
  handler: async (ctx, { spaceId, rev, messageIds, draft: next }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped) return false;
    if (next !== undefined)
      await ctx.db.patch("photonThreads", thread._id, { draft: next ?? undefined });
    await dropWords(ctx, spaceId, messageIds);
    return true;
  },
});

/**
 * YES: takes the draft waiting for it, clearing it and the turn's words in the same
 * transaction, so two YES turns cannot both publish it. Refuses a draft the person has not
 * been shown the consent line for.
 */
export const takeDraft = internalMutation({
  args: { spaceId: v.string(), rev: v.number(), messageIds: v.array(v.string()) },
  returns: v.union(
    v.object({ status: v.literal("taken"), draft }),
    v.object({ status: v.literal("superseded") }),
    v.object({ status: v.literal("nothing") }),
    v.object({ status: v.literal("no_consent") }),
  ),
  handler: async (ctx, { spaceId, rev, messageIds }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped)
      return { status: "superseded" as const };
    const held = liveDraft(thread, Date.now());
    if (held === null || held.step !== "yes" || held.cornerSlug === undefined)
      return { status: "nothing" as const };
    if (!thread.consentSent) return { status: "no_consent" as const };
    await ctx.db.patch("photonThreads", thread._id, { draft: undefined });
    await dropWords(ctx, spaceId, messageIds);
    return { status: "taken" as const, draft: held };
  },
});

/**
 * Puts a taken draft back after its save was refused, so another YES can try. Only while no
 * message arrived since the turn (its revision is unchanged), the thread holds no other draft
 * and was not stopped, and never past the draft's day.
 */
export const restoreDraft = internalMutation({
  args: { spaceId: v.string(), rev: v.number(), draft },
  returns: v.null(),
  handler: async (ctx, { spaceId, rev, draft: held }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped || thread.draft !== undefined)
      return null;
    if (Date.now() - held.heldSince > PHOTON_HOLD_MS) return null;
    await ctx.db.patch("photonThreads", thread._id, { draft: held });
    return null;
  },
});

/** Counts an account saved after a YES. */
export const markSaved = internalMutation({
  args: { spaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread) await ctx.db.patch("photonThreads", thread._id, { saved: thread.saved + 1 });
    return null;
  },
});

/** The consent line went out on the line. */
export const markConsent = internalMutation({
  args: { spaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread) await ctx.db.patch("photonThreads", thread._id, { consentSent: true });
    return null;
  },
});

/**
 * STOP, from a turn or from the webhook while texting is off: deletes every held word in the
 * thread, stops reading it (recording a stopped thread if this was the first text), raises the
 * revision so a running turn writes nothing, and marks the seat for release. The seat is found
 * by the space, or by the sender when no text tied it to the space yet. Returns the seat to
 * release (photonSeats.release).
 */
export const stop = internalMutation({
  args: { spaceId: v.string(), senderKey: v.optional(v.string()) },
  returns: v.union(v.id("photonSeats"), v.null()),
  handler: async (ctx, { spaceId, senderKey }) => {
    const bySpace = (
      await ctx.db
        .query("photonSeats")
        .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
        .collect()
    ).find((s) => s.state !== "released");
    const seat = bySpace ?? (senderKey ? await liveSeatOf(ctx, senderKey) : null);
    const thread = await threadOf(ctx, spaceId);
    if (thread) {
      await ctx.db.patch("photonThreads", thread._id, {
        draft: undefined,
        stopped: true,
        rev: thread.rev + 1,
      });
    } else {
      await ctx.db.insert("photonThreads", {
        spaceId,
        room: seat?.room ?? "public",
        consentSent: false,
        rev: 1,
        saved: 0,
        stopped: true,
      });
    }
    await dropWords(ctx, spaceId);
    if (!seat) return null;
    if (seat.state !== "releasing") {
      await ctx.db.patch("photonSeats", seat._id, { state: "releasing" });
    }
    return seat._id;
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

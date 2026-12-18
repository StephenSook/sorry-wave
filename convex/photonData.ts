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
import { savedUnder, takeBackAccount } from "./accounts";
import { turnClass } from "./schema";
import { cornerBySlug } from "./corners";
import { getKernel } from "./kernel";
import {
  LOST_LINE_REFUSALS,
  PHOTON_HOLD_MS,
  rateLimiter,
  SAVED_LINE_MS,
  SAVING_STALE_MS,
  SPEND_PERIOD_MS,
} from "./limits";
import { photon, photonOn } from "./photon";
import { intentOf, isStart, LINES, takeBackCode } from "./photonText";
import { placeMovement } from "../src/kernel/place";
import type { Movement } from "./parse/grammar";

const messageKind = v.union(v.literal("text"), v.literal("voice"), v.literal("attachment"));

async function threadOf(ctx: QueryCtx, spaceId: string) {
  return await ctx.db
    .query("photonThreads")
    .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
    .unique();
}

/** The consent line now in use went out on this thread. An older line does not count. */
function consentGiven(thread: Doc<"photonThreads"> | null): boolean {
  return thread?.consentKey !== undefined;
}

/** How many of a thread's newest sends are searched for its consent line or a saved line. */
const SEND_LOOKBACK = 100;

/**
 * When Photon delivered the thread's consent line: "waiting" while it is still being sent,
 * "failed" when Photon refused it, its send was cancelled, or it can no longer be found among
 * the newest SEND_LOOKBACK; null when none went out. Without proof of delivery the line is
 * sent again.
 */
async function consentDelivered(
  ctx: MutationCtx,
  thread: Doc<"photonThreads">,
): Promise<number | "waiting" | "failed" | null> {
  return await lineDelivered(ctx, thread.spaceId, thread.consentKey);
}

/** When Photon delivered the reply queued under `key`, as consentDelivered says it. */
async function lineDelivered(
  ctx: MutationCtx,
  spaceId: string,
  key: string | undefined,
): Promise<number | "waiting" | "failed" | null> {
  if (key === undefined) return null;
  const sends = await ctx.runQuery(components.photon.outbox.list, {
    spaceId,
    limit: SEND_LOOKBACK,
  });
  const line = sends.find((s) => s.idempotencyKey === key);
  if (line === undefined) return "failed";
  if (line.status === "sent" && line.sentAt !== undefined) return line.sentAt;
  if (line.status === "pending" || line.status === "sending") return "waiting";
  return "failed";
}

/** Forgets a consent line the person may not have got, so the next turn sends it again. */
async function clearConsent(ctx: MutationCtx, thread: Doc<"photonThreads">) {
  await ctx.db.patch("photonThreads", thread._id, { consentSent: false, consentKey: undefined });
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

/** A voice note still being heard: held back from its turn until hearing settles. */
const hearing = (row: Doc<"photonMessages">) =>
  row.voiceState === "waiting" || row.voiceState === "working";

/** Marks every voice note of the space still being heard as stopped: none goes to a turn. */
async function stopVoices(ctx: MutationCtx, spaceId: string) {
  const rows = await ctx.db
    .query("photonMessages")
    .withIndex("by_space_receivedAt", (q) => q.eq("spaceId", spaceId))
    .collect();
  for (const row of rows) {
    if (hearing(row))
      await ctx.db.patch("photonMessages", row._id, { voiceState: "stopped", held: undefined });
  }
}

type Queued = {
  platform: string;
  message: unknown;
  senderId: string;
  kind?: string;
};

/** Hands a stored message to the component's queue; its turn calls photonTurn.respond. */
async function enqueue(ctx: MutationCtx, spaceId: string, messageId: string, queued: Queued) {
  await ctx.runMutation(components.photon.inbound.enqueue, {
    spaceId,
    messageId,
    platform: queued.platform,
    message: queued.message,
    senderId: queued.senderId,
    ...(queued.kind ? { kind: queued.kind } : {}),
    triggersTurn: true,
    mode: "collapse",
    debounceMs: 0,
    onTurn: await createFunctionHandle(internal.photonTurn.respond),
  });
}

/**
 * One verified, cleaned message. A redelivery (Photon delivers at least once) is found by its
 * message id before anything is written, and changes nothing. A new one is stored with its
 * scrubbed words, ties its sender's seat to the space, raises the thread's revision, and goes
 * to the component's queue in the same transaction, so a failure stores nothing and Photon's
 * retry starts clean.
 *
 * A voice note is held back instead: it is stored without a revision and handed to
 * photonVoice.hear, and goes to the queue, raising the revision, once its hearing settles. Its
 * revision comes when it is queued, so a turn already running is not overtaken by a message
 * that cannot be carried into the next turn yet. Typed STOP beside a voice note is a STOP now,
 * and nothing is sent to be heard.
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
    /** When Photon received the message (its createdAt). */
    sentAt: v.optional(v.number()),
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
    const voice = read && args.kind === "voice" && args.voiceAttachmentId !== undefined;
    const hold = voice && !(args.words !== undefined && intentOf(args.words).kind === "stop");
    // A held voice note raises the revision when it is queued (settleVoice), not now.
    const rev = (thread?.rev ?? 0) + (hold ? 0 : 1);
    const queued: Queued = {
      platform: args.platform,
      message: args.stored,
      senderId: args.agentSenderId,
      ...(args.spaceKind ? { kind: args.spaceKind } : {}),
    };
    const now = Date.now();
    await ctx.db.insert("photonMessages", {
      messageId: args.messageId,
      spaceId: args.spaceId,
      kind: args.kind,
      ...(read && args.words ? { words: args.words, wordsExpireAt: now + PHOTON_HOLD_MS } : {}),
      ...(voice
        ? {
            voiceAttachmentId: args.voiceAttachmentId,
            voiceSentAt: Math.min(args.sentAt ?? now, now),
            voiceState: hold ? ("waiting" as const) : ("stopped" as const),
          }
        : {}),
      ...(hold ? { held: queued } : {}),
      sentAt: Math.min(args.sentAt ?? now, now),
      clock: args.sentAt === undefined ? "arrival" : args.sentAt > now ? "ahead" : "photon",
      receivedAt: now,
      ...(answered && !hold ? { rev } : {}),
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
        ...(restart
          ? {
              stopped: undefined,
              consentSent: false,
              consentKey: undefined,
              draft: undefined,
              saving: undefined,
              lost: undefined,
            }
          : {}),
      });
    }

    if (hold) {
      await ctx.scheduler.runAfter(0, internal.photonVoice.hear, { messageId: args.messageId });
      return { fresh: true, read };
    }
    await enqueue(ctx, args.spaceId, args.messageId, queued);
    return { fresh: true, read };
  },
});

/**
 * Starts hearing a waiting voice note, or settles it without hearing. A thread not yet shown
 * the consent line (which names AssemblyAI) is not heard: the note is answered as early. With
 * `capMicroUsd` absent (texting's voice is off, paused or not configured), or past any limit,
 * it is answered as busy. Otherwise every limit is taken in this one transaction, the note is
 * working, and the caller sends it to AssemblyAI.
 */
export const claimVoice = internalMutation({
  args: {
    messageId: v.string(),
    capMicroUsd: v.optional(v.number()),
    costMicroUsd: v.number(),
  },
  returns: v.union(
    v.object({
      go: v.literal(true),
      attachmentId: v.string(),
    }),
    v.object({ go: v.literal(false) }),
  ),
  handler: async (ctx, { messageId, capMicroUsd, costMicroUsd }) => {
    const row = await messageOf(ctx, messageId);
    if (row === null || row.voiceState !== "waiting" || row.voiceAttachmentId === undefined)
      return { go: false as const };
    const thread = await threadOf(ctx, row.spaceId);
    const delivered = thread === null ? null : await consentDelivered(ctx, thread);
    if (delivered === "failed" && thread !== null) await clearConsent(ctx, thread);
    // Photon's own time for the note, so a webhook that reached us late does not count.
    const sentAt = row.voiceSentAt ?? row.receivedAt;
    if (typeof delivered !== "number" || sentAt <= delivered) {
      await settleVoice(ctx, row, "early");
      return { go: false as const };
    }
    if (capMicroUsd === undefined) {
      await settleVoice(ctx, row, "busy");
      return { go: false as const };
    }
    const checks = [
      ["photonVoicePerThread", { key: row.spaceId }],
      ["photonVoiceDaily", {}],
      [
        "spendDaily",
        {
          count: costMicroUsd,
          config: { kind: "fixed window", rate: capMicroUsd, period: SPEND_PERIOD_MS },
        },
      ],
    ] as const;
    for (const [name, opts] of checks) {
      if (!(await rateLimiter.check(ctx, name, opts)).ok) {
        await settleVoice(ctx, row, "busy");
        return { go: false as const };
      }
    }
    for (const [name, opts] of checks) await rateLimiter.limit(ctx, name, opts);
    await ctx.db.patch("photonMessages", row._id, { voiceState: "working" });
    return { go: true as const, attachmentId: row.voiceAttachmentId };
  },
});

/**
 * A voice note's hearing is over: `heard` with its scrubbed words, or not heard and why.
 * Idempotent: a note no longer being heard is left as it is.
 */
export const finishVoice = internalMutation({
  args: {
    messageId: v.string(),
    outcome: v.union(v.literal("heard"), v.literal("busy"), v.literal("failed")),
    words: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, outcome, words }) => {
    const row = await messageOf(ctx, messageId);
    if (row !== null) await settleVoice(ctx, row, outcome, words);
    return null;
  },
});

async function messageOf(ctx: QueryCtx, messageId: string) {
  return await ctx.db
    .query("photonMessages")
    .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
    .unique();
}

/**
 * Settles a voice note being heard and queues it for a turn as the thread's newest message.
 * Heard words join any typed beside the note and are held from when the note arrived, so
 * they keep the consent line's day. In a stopped thread, or with texting switched off, nothing
 * is kept or queued: the words are dropped here.
 */
async function settleVoice(
  ctx: MutationCtx,
  row: Doc<"photonMessages">,
  outcome: "heard" | "early" | "busy" | "failed",
  heardWords?: string,
) {
  if (!hearing(row)) return;
  const thread = await threadOf(ctx, row.spaceId);
  if (thread === null || thread.stopped || !photonOn()) {
    await ctx.db.patch("photonMessages", row._id, {
      voiceState: "stopped",
      held: undefined,
      words: undefined,
      wordsExpireAt: undefined,
    });
    return;
  }
  const heard = outcome === "heard" ? (heardWords ?? "").trim() : "";
  const state = outcome === "heard" && heard === "" ? "failed" : outcome;
  const expireAt = row.receivedAt + PHOTON_HOLD_MS;
  const joined = [row.words ?? "", heard].join(" ").trim();
  // A typed caption and a heard note are two inputs: together they are never a TAKE BACK,
  // which must come whole from one.
  const words =
    row.words && heard && intentOf(joined).kind === "takeBack" ? `${joined} [voice]` : joined;
  const rev = thread.rev + 1;
  // A message that reached us after the note was sent (by Photon's send time): the note joins
  // as newest, but may have been said before it, so its YES must not confirm a newer draft.
  // Judged by the note's send time, not its arrival, since a voice webhook can land after a
  // text sent later. A message sent just before the note can count too: that only costs a YES.
  const later = await ctx.db
    .query("photonMessages")
    .withIndex("by_space_receivedAt", (q) =>
      q.eq("spaceId", row.spaceId).gt("receivedAt", row.voiceSentAt ?? row.receivedAt),
    )
    .filter((q) => q.neq(q.field("_id"), row._id))
    .first();
  await ctx.db.patch("photonMessages", row._id, {
    voiceState: state,
    held: undefined,
    rev,
    ...(later !== null ? { voiceLate: true } : {}),
    ...(words !== "" && expireAt > Date.now()
      ? { words, wordsExpireAt: expireAt }
      : { words: undefined, wordsExpireAt: undefined }),
  });
  await ctx.db.patch("photonThreads", thread._id, { rev });
  if (row.held) await enqueue(ctx, row.spaceId, row.messageId, row.held);
}

/** Whether a voice note is still being heard: STOP turns it off part way. */
export const voiceWorking = internalQuery({
  args: { messageId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { messageId }) => {
    const row = await messageOf(ctx, messageId);
    return row?.voiceState === "working";
  },
});

/** Records an AssemblyAI transcript to delete; photonVoice.erase removes the row once it is. */
export const addVoiceJob = internalMutation({
  args: { transcriptId: v.string() },
  returns: v.null(),
  handler: async (ctx, { transcriptId }) => {
    await ctx.db.insert("photonVoiceJobs", { transcriptId, createdAt: Date.now() });
    return null;
  },
});

export const dropVoiceJob = internalMutation({
  args: { transcriptId: v.string() },
  returns: v.null(),
  handler: async (ctx, { transcriptId }) => {
    const rows = await ctx.db
      .query("photonVoiceJobs")
      .withIndex("by_transcriptId", (q) => q.eq("transcriptId", transcriptId))
      .collect();
    for (const row of rows) await ctx.db.delete("photonVoiceJobs", row._id);
    return null;
  },
});

/** Transcripts recorded before `before` and not yet confirmed deleted, oldest first. */
export const voiceJobsDue = internalQuery({
  args: { before: v.number(), limit: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { before, limit }) => {
    const rows = await ctx.db
      .query("photonVoiceJobs")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", before))
      .take(limit);
    return rows.map((r) => r.transcriptId);
  },
});

/**
 * Voice notes whose hearing has not settled since `before` (a hearing that stopped part way)
 * are answered as failed, so no note is held back from its turn for good. Returns how many.
 */
export const failStuckVoices = internalMutation({
  args: { before: v.number(), limit: v.number() },
  returns: v.number(),
  handler: async (ctx, { before, limit }) => {
    let failed = 0;
    for (const state of ["waiting", "working"] as const) {
      const rows = await ctx.db
        .query("photonMessages")
        .withIndex("by_voiceState_receivedAt", (q) =>
          q.eq("voiceState", state).lt("receivedAt", before),
        )
        .take(limit);
      for (const row of rows) {
        await settleVoice(ctx, row, "failed");
        failed += 1;
      }
    }
    return failed;
  },
});

const draft = v.object({
  words: v.string(),
  step: v.union(v.literal("corner"), v.literal("leg"), v.literal("yes")),
  cornerSlug: v.optional(v.string()),
  fromLeg: v.optional(v.string()),
  legOptions: v.optional(v.array(v.string())),
  movement: v.optional(turnClass),
  statedKey: v.optional(v.string()),
  heldSince: v.number(),
});

/**
 * Whether the line saying a held story ran out is still owed, as saved lines are (savedOwed):
 * not once Photon has sent it (the record ends), nor while its send is pending; again when
 * Photon refused it, a newer message cancelled it, or it is no longer among the newest
 * SEND_LOOKBACK sends. Photon refusing it LOST_LINE_REFUSALS times ends the record too.
 */
async function lostOwed(ctx: MutationCtx, thread: Doc<"photonThreads">): Promise<boolean> {
  const lost = thread.lost;
  if (lost === undefined) return false;
  if (lost.key === undefined) return true;
  const sends = await ctx.runQuery(components.photon.outbox.list, {
    spaceId: thread.spaceId,
    limit: SEND_LOOKBACK,
  });
  const send = sends.find((s) => s.idempotencyKey === lost.key);
  if (send?.status === "sent") {
    await ctx.db.patch("photonThreads", thread._id, { lost: undefined });
    return false;
  }
  if (send?.status === "pending" || send?.status === "sending") return false;
  const refused = (lost.refused ?? 0) + (send?.status === "failed" ? 1 : 0);
  if (refused >= LOST_LINE_REFUSALS) {
    await ctx.db.patch("photonThreads", thread._id, { lost: undefined });
    return false;
  }
  await ctx.db.patch("photonThreads", thread._id, {
    lost: { at: lost.at, ...(refused > 0 ? { refused } : {}) },
  });
  return true;
}

/**
 * Sends the line saying a held story ran out as a reply of the turn `turnId`, and records the
 * send's outbox key in the same transaction, so no other turn sends it too; the record ends
 * once Photon has sent it (lostOwed). Not charged to the hourly reply budget: it is a lost
 * story's only notice. "skip" when it is not owed or another turn is sending it, "stop" when
 * the thread stopped or Photon refused the send.
 */
export const sendLost = internalMutation({
  args: { spaceId: v.string(), turnId: v.string() },
  returns: v.union(v.literal("sent"), v.literal("skip"), v.literal("stop")),
  handler: async (ctx, { spaceId, turnId }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.stopped) return "stop";
    const lost = thread.lost;
    if (lost === undefined || lost.key !== undefined) return "skip";
    const sent = await photon.sendMessage(ctx, {
      spaceId,
      turnId,
      content: { type: "text", format: "plain", text: LINES.pastItsDay },
    });
    if (!sent.queued || sent.idempotencyKey === undefined) return "stop";
    await ctx.db.patch("photonThreads", thread._id, {
      lost: { ...lost, key: sent.idempotencyKey },
    });
    return "sent";
  },
});

/** Whether an earlier YES's save is still running on the thread (takeDraft's mark). */
function savingNow(thread: Doc<"photonThreads"> | null, now: number): boolean {
  return thread?.saving !== undefined && now - thread.saving.at < SAVING_STALE_MS;
}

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
    let sentAt = now;
    for (const messageId of messageIds) {
      const row = await ctx.db
        .query("photonMessages")
        .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
        .unique();
      if (row !== null && row.spaceId === spaceId) {
        const live = row.wordsExpireAt !== undefined && row.wordsExpireAt > now;
        messages.push({
          kind: row.kind,
          words: live ? (row.words ?? "") : "",
          ...(row.voiceState !== undefined ? { voice: row.voiceState } : {}),
          ...(row.voiceLate ? { late: true } : {}),
        });
        rev = Math.max(rev, row.rev ?? 0);
        receivedAt = Math.min(receivedAt, row.receivedAt);
        sentAt = Math.min(sentAt, row.sentAt ?? row.voiceSentAt ?? row.receivedAt);
      }
    }
    return {
      rev,
      receivedAt,
      /** When the person sent the oldest of the messages (Photon's stamp, else arrival). */
      sentAt,
      stopped: thread?.stopped === true,
      room: thread?.room ?? ("public" as const),
      consentSent: consentGiven(thread),
      draft: liveDraft(thread, now),
      saving: savingNow(thread, now),
      /** The running save's revision: a YES waiting on it is answered by that save's line. */
      ...(thread?.saving !== undefined && savingNow(thread, now)
        ? { savingRev: thread.saving.rev }
        : {}),
      /** A held story ran out unsaved, or its hold has just ended: takeDraft says so to a YES. */
      lost: thread?.lost !== undefined || (thread?.draft !== undefined && !liveDraft(thread, now)),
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
 * Records the line saying a story saved, for the next turn able to send it (savedOwed), and
 * returns when, which names the line. Null, recording nothing, once the thread has stopped, or
 * if it stopped after the turn's messages arrived (`since`), even if START has come since:
 * nothing from before a STOP goes out after it.
 */
export const noteSaved = internalMutation({
  args: {
    spaceId: v.string(),
    text: v.string(),
    since: v.number(),
    accountId: v.optional(v.id("accounts")),
    /** The saving turn's revision: its save's mark ends here, with the line recorded. */
    rev: v.optional(v.number()),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { spaceId, text, since, accountId, rev }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null) return null;
    if (rev !== undefined && thread.saving?.rev === rev)
      await ctx.db.patch("photonThreads", thread._id, { saving: undefined });
    if (thread.stopped) return null;
    // A story taken back before its line is recorded gets no line.
    if (accountId !== undefined) {
      const account = await ctx.db.get("accounts", accountId);
      if (account === null || account.status === "removed") return null;
    }
    if (thread.stoppedAt !== undefined && thread.stoppedAt >= since) return null;
    const now = Date.now();
    const lines = (thread.savedLines ?? []).filter((l) => now - l.at <= SAVED_LINE_MS);
    // Distinct even if two saves land in the same millisecond.
    const at = Math.max(now, (lines.at(-1)?.at ?? 0) + 1);
    await ctx.db.patch("photonThreads", thread._id, {
      savedLines: [
        ...lines,
        { text, at, ...(accountId ? { accountId } : {}), ...(rev !== undefined ? { rev } : {}) },
      ],
    });
    return at;
  },
});

/**
 * The saved lines a turn should send now, oldest first. Drops the ones Photon sent and the
 * ones older than SAVED_LINE_MS, leaves the ones still being sent, and forgets the send of
 * any that Photon refused, that a newer message cancelled or that can no longer be found among
 * the newest SEND_LOOKBACK, so they go out again. Nothing, and clears them, once the thread
 * has stopped.
 */
export const savedOwed = internalMutation({
  args: { spaceId: v.string() },
  returns: v.array(v.object({ text: v.string(), at: v.number(), rev: v.optional(v.number()) })),
  handler: async (ctx, { spaceId }) => {
    const thread = await threadOf(ctx, spaceId);
    const lines = thread?.savedLines;
    if (thread === null || lines === undefined) return [];
    if (thread.stopped) {
      await ctx.db.patch("photonThreads", thread._id, { savedLines: undefined });
      return [];
    }
    const sends = lines.some((l) => l.key !== undefined)
      ? await ctx.runQuery(components.photon.outbox.list, { spaceId, limit: SEND_LOOKBACK })
      : [];
    const now = Date.now();
    const keep: typeof lines = [];
    const owed: { text: string; at: number; rev?: number }[] = [];
    for (const line of lines) {
      if (now - line.at > SAVED_LINE_MS) continue;
      if (line.key !== undefined) {
        const send = sends.find((s) => s.idempotencyKey === line.key);
        if (send?.status === "sent") continue;
        if (send?.status === "pending" || send?.status === "sending") {
          keep.push(line);
          continue;
        }
      }
      // The send is forgotten, so the line goes out again; it stays linked to its story.
      keep.push({
        text: line.text,
        at: line.at,
        ...(line.accountId ? { accountId: line.accountId } : {}),
        ...(line.rev !== undefined ? { rev: line.rev } : {}),
      });
      owed.push({
        text: line.text,
        at: line.at,
        ...(line.rev !== undefined ? { rev: line.rev } : {}),
      });
    }
    await ctx.db.patch("photonThreads", thread._id, {
      savedLines: keep.length > 0 ? keep : undefined,
    });
    return owed;
  },
});

/**
 * Sends the saved line recorded at `at` as a reply of the turn `turnId`, and records the
 * send's outbox key in the same transaction, so once it is queued no other turn sees it unsent.
 * "skip" when there is nothing to send: the line is gone or another turn is sending it. "stop"
 * when this turn should send nothing more: the thread stopped, or Photon refused the send
 * because a newer message overtook the turn.
 */
export const sendSaved = internalMutation({
  args: { spaceId: v.string(), turnId: v.string(), at: v.number() },
  returns: v.union(v.literal("sent"), v.literal("skip"), v.literal("stop")),
  handler: async (ctx, { spaceId, turnId, at }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.stopped) return "stop";
    const lines = thread.savedLines ?? [];
    const line = lines.find((l) => l.at === at);
    if (line === undefined || line.key !== undefined) return "skip";
    // A line whose story was taken back, here or on the corner, is dropped unsent.
    if (line.accountId !== undefined) {
      const account = await ctx.db.get("accounts", line.accountId);
      if (account === null || account.status === "removed") {
        const rest = lines.filter((l) => l.at !== at);
        await ctx.db.patch("photonThreads", thread._id, {
          savedLines: rest.length > 0 ? rest : undefined,
        });
        return "skip";
      }
    }
    // Not charged to the hourly reply budget: this line carries the story's take-back number,
    // its only way back, so a thread that spent its replies still gets it. Saves bound these
    // lines instead: at most 5 in 10 minutes per thread (accountAddPerDevice).
    const sent = await photon.sendMessage(ctx, {
      spaceId,
      turnId,
      content: { type: "text", format: "plain", text: line.text },
    });
    if (!sent.queued || sent.idempotencyKey === undefined) return "stop";
    const key = sent.idempotencyKey;
    await ctx.db.patch("photonThreads", thread._id, {
      savedLines: lines.map((l) => (l.at === at ? { ...l, key } : l)),
    });
    return "sent";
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
    // A newer turn that sets or clears the draft is a correction: it also ends a running
    // save's mark, so a refused save can no longer put the older story back (restoreDraft).
    // A new draft also ends a lost story's notice; a correction that held nothing keeps it.
    if (next !== undefined)
      await ctx.db.patch("photonThreads", thread._id, {
        draft: next ?? undefined,
        saving: undefined,
        ...(next !== null ? { lost: undefined } : {}),
      });
    await dropWords(ctx, spaceId, messageIds);
    return true;
  },
});

/**
 * TAKE BACK with a story's number, in one transaction with the turn's revision check: takes
 * back the story saved under `keyHash` (the thread's stand-in for a device key) whose number
 * (takeBackCode) each code names, as the site's removeMine does, and drops any line still owed
 * saying it saved. Only this thread's stories can match. A number two of them share takes
 * neither. One result per code, in order.
 */
export const takeBack = internalMutation({
  args: {
    spaceId: v.string(),
    rev: v.number(),
    messageIds: v.array(v.string()),
    keyHash: v.string(),
    codes: v.array(v.string()),
  },
  returns: v.union(
    v.literal("superseded"),
    v.array(
      v.union(v.literal("removed"), v.literal("already"), v.literal("shared"), v.literal("none")),
    ),
  ),
  handler: async (ctx, { spaceId, rev, messageIds, keyHash, codes }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped) return "superseded";
    await dropWords(ctx, spaceId, messageIds);
    const mine = await savedUnder(ctx, keyHash);
    // Lines from before lines named their story could be about any story, so none is sent.
    let lines = (thread.savedLines ?? []).filter((l) => l.accountId !== undefined);
    const results: ("removed" | "already" | "shared" | "none")[] = [];
    for (const code of codes) {
      const named = mine.filter((m) => takeBackCode(m.account._id) === code);
      if (named.length !== 1) {
        results.push(named.length === 0 ? "none" : "shared");
        continue;
      }
      const { account, room } = named[0]!;
      lines = lines.filter((l) => l.accountId !== account._id);
      results.push((await takeBackAccount(ctx, account, room)) ? "removed" : "already");
    }
    await ctx.db.patch("photonThreads", thread._id, {
      savedLines: lines.length > 0 ? lines : undefined,
    });
    return results;
  },
});

/**
 * YES: takes the draft waiting for it, clearing it and the turn's words in the same
 * transaction, so two YES turns cannot both publish it, and marks the save as running
 * (`saving`) until it is recorded (noteSaved) or the draft is put back (restoreDraft). A YES
 * that finds that mark, and no draft, is told so ("saving"). Refuses a draft the person has
 * not been shown the consent line for.
 */
export const takeDraft = internalMutation({
  args: {
    spaceId: v.string(),
    rev: v.number(),
    messageIds: v.array(v.string()),
    /**
     * The YES's own send time, less CONFIRM_MARGIN_MS: the consent line and the reading must
     * have been sent (accepted by Photon) by then.
     */
    since: v.number(),
  },
  returns: v.union(
    v.object({ status: v.literal("taken"), draft }),
    v.object({ status: v.literal("superseded") }),
    v.object({ status: v.literal("nothing") }),
    v.object({ status: v.literal("no_consent"), resend: v.boolean(), cornerSlug: v.string() }),
    v.object({ status: v.literal("unstated"), draft }),
    v.object({ status: v.literal("saving"), rev: v.number() }),
    v.object({ status: v.literal("lost") }),
  ),
  handler: async (ctx, { spaceId, rev, messageIds, since }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped)
      return { status: "superseded" as const };
    const now = Date.now();
    const held = liveDraft(thread, now);
    if (held === null || held.step !== "yes" || held.cornerSlug === undefined) {
      // A YES sent twice: an earlier YES took the draft and its save is still running.
      if (thread.saving !== undefined && savingNow(thread, now))
        return { status: "saving" as const, rev: thread.saving.rev };
      // A held story whose hold ran out unsaved, here or before: this YES is told to text it
      // again, unless that line has gone out or is going out (lostOwed, sendLost).
      if (thread.draft !== undefined && held === null) {
        await ctx.db.patch("photonThreads", thread._id, { draft: undefined, lost: { at: now } });
        await dropWords(ctx, spaceId, messageIds);
        return { status: "lost" as const };
      }
      if (!(await lostOwed(ctx, thread))) return { status: "nothing" as const };
      await dropWords(ctx, spaceId, messageIds);
      return { status: "lost" as const };
    }
    // Publishing needs the consent line delivered, not only queued.
    const delivered = await consentDelivered(ctx, thread);
    if (typeof delivered !== "number") {
      if (delivered !== "waiting") await clearConsent(ctx, thread);
      return {
        status: "no_consent" as const,
        resend: delivered !== "waiting",
        cornerSlug: held.cornerSlug,
      };
    }
    // Sent, but after the person said YES: the YES came before they could read it.
    if (delivered > since)
      return { status: "no_consent" as const, resend: false, cornerSlug: held.cornerSlug };
    // A YES confirms only a reading the person was sent before they said it: not one still
    // being sent, one a newer message cancelled, or one from before replies were tracked.
    // "Sent" is Photon accepting the reply; Photon does not report delivery to the phone.
    const stated = await lineDelivered(ctx, spaceId, held.statedKey);
    if (typeof stated !== "number" || stated > since)
      return { status: "unstated" as const, draft: held };
    await ctx.db.patch("photonThreads", thread._id, {
      draft: undefined,
      saving: { rev, at: Date.now() },
    });
    await dropWords(ctx, spaceId, messageIds);
    return { status: "taken" as const, draft: held };
  },
});

/**
 * Puts a taken draft back after its save was refused, so another YES can try, and ends the
 * save's mark. Only while the thread holds no other draft and was not stopped, and never past
 * the draft's day. A message that arrived since the turn does not stop it while the save's
 * mark is this turn's: a YES sent twice waits on that mark and then takes the draft back.
 * A correction that arrived since holds its own draft, so it is never overwritten.
 */
export const restoreDraft = internalMutation({
  args: { spaceId: v.string(), rev: v.number(), draft },
  returns: v.union(v.literal("restored"), v.literal("lost"), v.literal("kept")),
  handler: async (ctx, { spaceId, rev, draft: held }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null) return "kept" as const;
    const ours = thread.saving?.rev === rev;
    const free = (thread.rev === rev || ours) && !thread.stopped && thread.draft === undefined;
    if (free && Date.now() - held.heldSince <= PHOTON_HOLD_MS) {
      await ctx.db.patch("photonThreads", thread._id, { draft: held, saving: undefined });
      return "restored" as const;
    }
    // Past its hold, the words cannot go back: the thread records when, holding no words, so
    // this turn or a YES that overtook it says to text the story again (takeDraft "lost").
    if (free) {
      await ctx.db.patch("photonThreads", thread._id, {
        saving: undefined,
        lost: { at: Date.now() },
      });
      return "lost" as const;
    }
    if (ours) await ctx.db.patch("photonThreads", thread._id, { saving: undefined });
    return "kept" as const;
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

/** The consent line was queued on the line, under the outbox key `key`. */
/**
 * Records the reply that asked for YES on the thread's waiting reading, once it is queued.
 * Only while no message arrived since the turn that wrote the reading (its revision is
 * unchanged): a later message may have replaced the reading.
 */
export const markStated = internalMutation({
  args: { spaceId: v.string(), rev: v.number(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId, rev, key }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread === null || thread.rev !== rev || thread.stopped) return null;
    if (thread.draft?.step !== "yes") return null;
    await ctx.db.patch("photonThreads", thread._id, { draft: { ...thread.draft, statedKey: key } });
    return null;
  },
});

export const markConsent = internalMutation({
  args: { spaceId: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId, key }) => {
    const thread = await threadOf(ctx, spaceId);
    if (thread) {
      await ctx.db.patch("photonThreads", thread._id, {
        consentSent: true,
        consentKey: key,
      });
    }
    return null;
  },
});

/**
 * STOP, from a turn or from the webhook while texting is off: deletes every held word in the
 * thread and any saved line not sent yet, stops reading it (recording a stopped thread if this was the first text), raises the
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
        saving: undefined,
        lost: undefined,
        stopped: true,
        rev: thread.rev + 1,
        stoppedAt: Date.now(),
        savedLines: undefined,
      });
    } else {
      await ctx.db.insert("photonThreads", {
        spaceId,
        room: seat?.room ?? "public",
        consentSent: false,
        rev: 1,
        saved: 0,
        stopped: true,
        stoppedAt: Date.now(),
      });
    }
    await dropWords(ctx, spaceId);
    await stopVoices(ctx, spaceId);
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
    // A corner still in its first seed is unknown here too, as on every page (corners.ts).
    const corner = await cornerBySlug(ctx, slug);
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

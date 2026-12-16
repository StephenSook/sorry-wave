// Text it instead: answers one turn of a thread (convex/photon.ts calls this for each turn).
//
// The words come from photonMessages, already scrubbed by the webhook. YES saves through the
// same path as the site: rooms.open and accounts.add, with the thread's space standing in for
// a device. The account's engine is "thread", and it keeps no words: the thread has no screen
// where the person checks them first, as the site does, so only the movement is saved.

import { ConvexError, v } from "convex/values";
import { legSide, legStreet } from "../src/corner/arrow";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, type ActionCtx } from "./_generated/server";
import { CORNER_LEXICONS } from "./parse/corners";
import { photon, photonOn } from "./photon";
import {
  CONSENT_LINE,
  decide,
  handleKey,
  intentOf,
  LINES,
  savedLine,
  yesPrompt,
  type Draft,
} from "./photonText";

/** STOP's reply goes out on the line before the seat is released and the line closes. */
const RELEASE_AFTER_STOP_MS = 20_000;

type Json = Record<string, unknown>;
const idOf = (m: unknown): string | undefined => {
  const id = (m as Json | null)?.id;
  return typeof id === "string" ? id : undefined;
};

export const respond = internalAction({
  args: {
    spaceId: v.string(),
    turnId: v.string(),
    messages: v.array(v.any()),
    carried: v.array(v.any()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const turn = { spaceId: args.spaceId, turnId: args.turnId };
    const done = async () => {
      await photon.completeTurn(ctx, turn);
      return null;
    };
    const messageIds = [...args.carried, ...args.messages]
      .map(idOf)
      .filter((id): id is string => id !== undefined);
    const state = await ctx.runQuery(internal.photonData.turnState, {
      spaceId: args.spaceId,
      messageIds,
    });
    if (!photonOn()) {
      // Switched off after these texts arrived: nothing is read or sent, but a STOP still counts.
      if (state.messages.some((m) => intentOf(m.words).kind === "stop"))
        await stopAndRelease(ctx, args.spaceId, 0);
      return await done();
    }
    if (state.stopped) {
      // Someone who stopped and holds a seat again: say how to restart, and read nothing.
      if (
        !(await photon.isCancelled(ctx, { turnId: args.turnId })) &&
        (await ctx.runMutation(internal.photonData.takeReply, { spaceId: args.spaceId }))
      ) {
        await photon.sendMessage(ctx, {
          ...turn,
          content: { type: "text", format: "plain", text: LINES.restart },
        });
      }
      return await done();
    }
    const decision = await decide({
      draft: state.draft,
      messages: state.messages,
      // A draft's day runs from when its first words arrived, not from when the turn ran.
      now: state.receivedAt,
      place: async (slug, parsed) =>
        await ctx.runQuery(internal.photonData.place, { slug, parsed }),
      legLabel: (slug, legId) => {
        const lexicon = CORNER_LEXICONS[slug];
        return `From the ${legSide(legId)} on ${lexicon ? legStreet(lexicon, legId) : legId}`;
      },
    });

    const replies: string[] = state.consentSent ? [] : [CONSENT_LINE];
    if (decision.act === "stop") {
      // Not gated on the revision: STOP always wins.
      await stopAndRelease(ctx, args.spaceId, RELEASE_AFTER_STOP_MS);
      replies.push(...decision.replies);
    } else if (decision.act === "publish") {
      const taken = await ctx.runMutation(internal.photonData.takeDraft, {
        spaceId: args.spaceId,
        rev: state.rev,
        messageIds,
      });
      if (taken.status === "superseded") return await done();
      replies.push(...decision.replies);
      if (taken.status === "nothing") replies.push(LINES.nothingWaiting);
      else if (taken.status === "no_consent" && state.draft?.cornerSlug) {
        // A line that may not have reached the person goes out again before the question.
        if (taken.resend && state.consentSent) replies.push(CONSENT_LINE);
        // The consent line goes out first (above); then the same reading asks again.
        replies.push(yesPrompt(state.draft.cornerSlug));
      } else if (taken.status === "taken") {
        replies.push(await save(ctx, args.spaceId, state.rev, state.room, taken.draft));
      }
    } else {
      const kept = await ctx.runMutation(internal.photonData.commit, {
        spaceId: args.spaceId,
        rev: state.rev,
        messageIds,
        ...(decision.draft !== undefined ? { draft: decision.draft } : {}),
      });
      if (!kept) return await done();
      replies.push(...decision.replies);
    }

    if (await photon.isCancelled(ctx, { turnId: args.turnId })) return await done();
    for (const text of replies) {
      if (!(await ctx.runMutation(internal.photonData.takeReply, { spaceId: args.spaceId }))) break;
      const sent = await photon.sendMessage(ctx, {
        ...turn,
        content: { type: "text", format: "plain", text },
      });
      if (!sent.queued) break;
      if (text === CONSENT_LINE && sent.idempotencyKey !== undefined) {
        await ctx.runMutation(internal.photonData.markConsent, {
          spaceId: args.spaceId,
          key: sent.idempotencyKey,
        });
      }
    }
    return await done();
  },
});

/**
 * Saves a taken draft on its corner and returns the reply that says how it went. A refused
 * save puts the draft back for another YES; once the account exists, nothing puts it back, so
 * a later failure cannot lead to a second account.
 */
async function save(
  ctx: ActionCtx,
  spaceId: string,
  rev: number,
  room: "public" | "judge",
  draft: Draft,
): Promise<string> {
  const slug = draft.cornerSlug;
  const secret = process.env.SW_PHOTON_HMAC_KEY;
  if (!secret || !slug) {
    console.error("photon save: not configured");
    await ctx.runMutation(internal.photonData.restoreDraft, { spaceId, rev, draft });
    return LINES.couldNotSave;
  }
  // The space stands in for a device key: stable per thread, and not the person's number.
  const keyHash = await handleKey(`space:${spaceId}`, secret);
  let held: boolean;
  try {
    const { roomId } = await ctx.runMutation(api.rooms.open, {
      cornerSlug: slug,
      keyHash,
      kind: room,
    });
    const saved = await ctx.runMutation(api.accounts.add, {
      roomId,
      keyHash,
      text: draft.words,
      ...(draft.fromLeg ? { fromLeg: draft.fromLeg } : {}),
      engine: "thread",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: false },
    });
    held = saved.held;
  } catch (error) {
    // A refusal (rate limit, pause) or a failure: nothing was saved, so another YES may try.
    console.error(`photon save: ${error instanceof ConvexError ? "refused" : "failed"}`);
    await ctx.runMutation(internal.photonData.restoreDraft, { spaceId, rev, draft });
    return LINES.couldNotSave;
  }
  try {
    await ctx.runMutation(internal.photonData.markSaved, { spaceId });
  } catch {
    // The account is saved; only the count missed it.
    console.error("photon save: count failed");
  }
  const site = process.env.CONVEX_SITE_URL ?? "";
  return savedLine(slug, `${site}/c/${slug}${room === "judge" ? "?judge" : ""}`, held);
}

/** STOP: stops the thread now and releases its seat after `delayMs`. */
async function stopAndRelease(ctx: ActionCtx, spaceId: string, delayMs: number): Promise<void> {
  const seatId: Id<"photonSeats"> | null = await ctx.runMutation(internal.photonData.stop, {
    spaceId,
  });
  if (seatId !== null) {
    await ctx.scheduler.runAfter(delayMs, internal.photonSeats.release, {
      seatId,
      reason: "stop",
    });
  }
}

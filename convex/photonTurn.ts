// Text it instead: answers one turn of a thread (convex/photon.ts calls this for each turn).
//
// The words come from photonMessages, already scrubbed by the webhook. YES publishes through
// the same path as the site: rooms.open and accounts.add, with the thread's space standing in
// for a device. The account's engine is "thread".

import { ConvexError, v } from "convex/values";
import { legSide, legStreet } from "../src/corner/arrow";
import { api, internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { CORNER_LEXICONS } from "./parse/corners";
import { photon, photonOn } from "./photon";
import { CONSENT_LINE, decide, handleKey, LINES, THREAD_CORNERS } from "./photonText";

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
    if (!photonOn()) {
      await photon.completeTurn(ctx, turn);
      return null;
    }
    const messageIds = [...args.carried, ...args.messages]
      .map(idOf)
      .filter((id): id is string => id !== undefined);
    const state = await ctx.runQuery(internal.photonData.turnState, {
      spaceId: args.spaceId,
      messageIds,
    });
    const decision = await decide({
      draft: state.draft,
      messages: state.messages,
      now: Date.now(),
      place: async (slug, parsed) =>
        await ctx.runQuery(internal.photonData.place, { slug, parsed }),
      legLabel: (slug, legId) => {
        const lexicon = CORNER_LEXICONS[slug];
        return `From the ${legSide(legId)} on ${lexicon ? legStreet(lexicon, legId) : legId}`;
      },
    });

    const replies: string[] = state.consentSent ? [] : [CONSENT_LINE];
    replies.push(...decision.replies);

    if (decision.act === "stop") {
      const seatId = await ctx.runMutation(internal.photonData.forget, { spaceId: args.spaceId });
      // Released shortly after, so the reply saying so can go out on the line first.
      if (seatId !== null)
        await ctx.scheduler.runAfter(20_000, internal.photonSeats.release, { seatId });
    } else if (decision.act === "publish") {
      replies.push(await publish(ctx, args.spaceId, state.room));
    } else if (decision.draft !== undefined) {
      await ctx.runMutation(internal.photonData.saveThread, {
        spaceId: args.spaceId,
        draft: decision.draft,
      });
    }

    if (await photon.isCancelled(ctx, { turnId: args.turnId })) return null;
    let sentConsent = false;
    for (const text of replies) {
      if (!(await ctx.runMutation(internal.photonData.takeReply, { spaceId: args.spaceId }))) break;
      const sent = await photon.sendMessage(ctx, {
        ...turn,
        content: { type: "text", format: "plain", text },
      });
      if (!sent.queued) break;
      if (text === CONSENT_LINE) sentConsent = true;
    }
    if (sentConsent)
      await ctx.runMutation(internal.photonData.saveThread, {
        spaceId: args.spaceId,
        consentSent: true,
      });
    await photon.completeTurn(ctx, turn);
    return null;
  },
});

/** Puts the held draft on its corner. Returns the reply that says how it went. */
async function publish(ctx: ActionCtx, spaceId: string, room: "public" | "judge"): Promise<string> {
  const draft = await ctx.runMutation(internal.photonData.takeDraft, { spaceId });
  if (draft === null || draft.cornerSlug === undefined) return LINES.nothingWaiting;
  const secret = process.env.SW_PHOTON_HMAC_KEY;
  if (!secret) {
    console.error("photon publish: not configured");
    await ctx.runMutation(internal.photonData.saveThread, { spaceId, draft });
    return LINES.couldNotSave;
  }
  // The space stands in for a device key: stable per thread, and not the person's number.
  const keyHash = await handleKey(`space:${spaceId}`, secret);
  try {
    const { roomId } = await ctx.runMutation(api.rooms.open, {
      cornerSlug: draft.cornerSlug,
      keyHash,
      kind: room,
    });
    const saved = await ctx.runMutation(api.accounts.add, {
      roomId,
      keyHash,
      text: draft.words,
      ...(draft.fromLeg ? { fromLeg: draft.fromLeg } : {}),
      engine: "thread",
      consent: { publicCorner: true, storeWords: true, trainingDisclosed: false },
    });
    await ctx.runMutation(internal.photonData.dropWords, { spaceId });
    await ctx.runMutation(internal.photonData.saveThread, { spaceId, published: true });
    const site = process.env.CONVEX_SITE_URL ?? "";
    const label = THREAD_CORNERS.find((c) => c.slug === draft.cornerSlug)?.label ?? "the corner";
    const link = `${site}/c/${draft.cornerSlug}${room === "judge" ? "?judge" : ""}`;
    return saved.held
      ? `Saved, but ${label} is busy right now, so it will not show. ${link}`
      : `It is on ${label}: ${link}`;
  } catch (error) {
    // A refusal (rate limit, pause) leaves the draft for another YES.
    console.error(`photon publish: ${error instanceof ConvexError ? "refused" : "failed"}`);
    await ctx.runMutation(internal.photonData.saveThread, { spaceId, draft });
    return LINES.couldNotSave;
  }
}

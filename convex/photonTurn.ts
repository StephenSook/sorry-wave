// Text it instead: answers one turn of a thread (convex/photon.ts calls this for each turn).
//
// The words come from photonMessages, already scrubbed by the webhook. YES saves through the
// same path as the site: rooms.open, then accounts.addFromThread (the internal twin of
// accounts.add, so no browser can save as a thread), with the thread's space standing in for
// a device. The account's engine is "thread", and it keeps no words: the thread has no screen
// where the person checks them first, as the site does, so only the movement is saved.

import { ConvexError, v } from "convex/values";
import { legSide, legStreet } from "../src/corner/arrow";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, type ActionCtx } from "./_generated/server";
import { CONFIRM_MARGIN_MS, SAVE_POLL_MS, SAVE_WAIT_MS } from "./limits";
import { CORNER_LEXICONS } from "./parse/corners";
import { photon, photonOn } from "./photon";
import {
  CONSENT_LINE,
  decide,
  handleKey,
  intentOf,
  LINES,
  savedLine,
  takeBackCode,
  takeBackLine,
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
    /** How many times this turn waited for an earlier YES's save (SAVE_POLL_MS apart). */
    waited: v.optional(v.number()),
    /** The revision of the turn whose save this turn waited on (its mark's rev). */
    waitedOn: v.optional(v.number()),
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
    const decideFor = async (draft: typeof state.draft, restate = false) =>
      await decide({
        draft,
        restate,
        saving: state.saving || state.lost || (args.waited ?? 0) > 0,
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
    const decision = await decideFor(state.draft);

    const replies: string[] = state.consentSent ? [] : [CONSENT_LINE];
    /** Whether this turn's last reply asks for YES on a reading it stores (markStated). */
    let stating = false;
    /** When this turn recorded the line saying its story saved (photonData.noteSaved). */
    let savedAt: number | null = null;
    /** This YES found nothing left after waiting on an earlier YES's save. */
    let afterSave = false;
    /**
     * Replies that end a save (refused, still running, gone after a wait): sent even when the
     * hour's reply budget is spent, like Saved lines, so a taken story never goes unanswered.
     * Only a turn that took a draft or waited on a save's mark adds one.
     */
    const free = new Set<string>();
    /** The save this YES waited on, by its turn's revision: its own Saved line answers it. */
    let waitRev: number | undefined;
    /** The held story that ran out, whose "text it again" line this turn sends (noteLostSaid). */
    let lostAt: number | undefined;
    if (decision.act === "stop") {
      // Not gated on the revision: STOP always wins.
      await stopAndRelease(ctx, args.spaceId, RELEASE_AFTER_STOP_MS);
      // STOP does not take a saved story back, so the reply says it stays.
      const up = await storyUp(ctx, args.spaceId);
      replies.push(
        ...decision.replies.map((l) => (l === LINES.stopped && up ? LINES.stoppedSaved : l)),
      );
    } else if (decision.act === "takeBack") {
      // Each number the turn gives names one story; with none, the turn says how.
      const codes = new Set<string>();
      for (const m of state.messages) {
        const intent = intentOf(m.words);
        if (intent.kind === "takeBack" && intent.code) codes.add(intent.code);
      }
      const lines = await takeBack(ctx, args.spaceId, state.rev, messageIds, [...codes]);
      if (lines === null) return await done();
      replies.push(...decision.replies, lines);
    } else if (decision.act === "publish") {
      const taken = await ctx.runMutation(internal.photonData.takeDraft, {
        spaceId: args.spaceId,
        rev: state.rev,
        messageIds,
        since: state.sentAt - CONFIRM_MARGIN_MS,
      });
      if (taken.status === "superseded") return await done();
      const waited = args.waited ?? 0;
      if (taken.status === "saving" && waited < SAVE_WAIT_MS / SAVE_POLL_MS) {
        // A YES sent twice: the first YES's save is still running, and Photon cancelled its
        // turn, so its reply will not go out. This turn runs again shortly, still open, and
        // answers once that save is recorded or its draft is put back.
        await ctx.scheduler.runAfter(SAVE_POLL_MS, internal.photonTurn.respond, {
          ...args,
          waited: waited + 1,
          waitedOn: taken.rev,
        });
        return null;
      }
      waitRev = taken.status === "saving" ? taken.rev : (args.waitedOn ?? state.savingRev);
      // The re-ask outcomes carry the draft as takeDraft found it: an earlier YES's refused
      // save may have put it back after this turn read the thread.
      if (taken.status === "unstated") {
        // The reading was not sent before this YES: it is stated again, with the side and turn
        // already picked, and waits for a YES to that reply. Words that read otherwise now, or
        // a draft without a turn, are read again (decide).
        const again = await decideFor(taken.draft, true);
        const kept = await ctx.runMutation(internal.photonData.commit, {
          spaceId: args.spaceId,
          rev: state.rev,
          messageIds,
          ...(again.draft !== undefined ? { draft: again.draft } : {}),
        });
        if (!kept) return await done();
        replies.push(...again.replies);
        stating = again.draft?.step === "yes";
      } else replies.push(...decision.replies);
      // An answer that ends here: the YES's own words are no longer needed.
      if (
        taken.status === "nothing" ||
        taken.status === "saving" ||
        taken.status === "no_consent"
      ) {
        // ("lost" dropped them in takeDraft.)
        const kept = await ctx.runMutation(internal.photonData.commit, {
          spaceId: args.spaceId,
          rev: state.rev,
          messageIds,
        });
        if (!kept) return await done();
      }
      // After waiting on an earlier YES's save, its Saved line answers this YES (owed below).
      if (taken.status === "nothing") afterSave = waited > 0 || state.saving;
      if (taken.status === "nothing" && !afterSave) replies.push(LINES.nothingWaiting);
      else if (taken.status === "saving") {
        replies.push(LINES.stillSaving);
        free.add(LINES.stillSaving);
      } else if (taken.status === "lost") {
        replies.push(LINES.pastItsDay);
        free.add(LINES.pastItsDay);
        lostAt = taken.at;
      } else if (taken.status === "no_consent") {
        // A line that may not have reached the person goes out again before the question.
        if (taken.resend && state.consentSent) replies.push(CONSENT_LINE);
        // The consent line goes out first (above); then the same reading asks again.
        replies.push(yesPrompt(taken.cornerSlug));
      } else if (taken.status === "taken") {
        const result = await save(ctx, args.spaceId, state.rev, state.room, taken.draft);
        // A saved story's line is recorded on the thread, so a newer turn sends it if this one
        // cannot; noteSaved records nothing if a STOP came after these messages.
        if (result.saved) {
          savedAt = await ctx.runMutation(internal.photonData.noteSaved, {
            spaceId: args.spaceId,
            text: result.text,
            since: state.receivedAt,
            rev: state.rev,
            ...(result.accountId ? { accountId: result.accountId } : {}),
          });
        } else {
          // Charged to the reply budget: a refused save put the draft back, so nothing is lost,
          // and a refusal repeats for as long as saves are paused.
          replies.push(result.text);
          // Past its hold the draft could not go back: that is said even with the budget spent.
          if (result.lostAt !== undefined) {
            free.add(result.text);
            lostAt = result.lostAt;
          }
        }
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
      stating = decision.draft?.step === "yes";
    }

    if (await photon.isCancelled(ctx, { turnId: args.turnId })) return await done();
    // Lines saying a story saved that have not gone out, whichever turn saved it: a newer
    // message can overtake a turn or cancel its unsent replies, so the turn that answers it
    // sends them, as replies of its own. Never on STOP. This turn's own line goes last.
    const owed =
      decision.act === "stop"
        ? []
        : await ctx.runMutation(internal.photonData.savedOwed, { spaceId: args.spaceId });
    if (afterSave) {
      // After the wait: the earlier save's Saved line answers this YES when it goes out below;
      // when none does (taken back, or stopped), this YES is told nothing is waiting.
      replies.push(LINES.nothingWaiting);
      free.add(LINES.nothingWaiting);
    }
    /** Saved lines queued in this turn: any of them, and the revisions of the saves they name. */
    let savedQueued = false;
    const savedRevs = new Set<number>();
    /** The hour's reply budget ran out in this turn: the replies it charges are skipped. */
    let spent = false;
    const lead = replies[0] === CONSENT_LINE ? 1 : 0;
    const line = (l: (typeof owed)[number]) => ({
      text: l.text,
      savedAt: l.at,
      ...(l.rev !== undefined ? { rev: l.rev } : {}),
    });
    const outgoing: { text: string; savedAt?: number; rev?: number; states?: boolean }[] = [
      ...replies.slice(0, lead).map((text) => ({ text })),
      ...owed.filter((l) => l.at !== savedAt).map(line),
      ...replies.slice(lead).map((text, i, all) => ({
        text,
        ...(stating && i === all.length - 1 ? { states: true } : {}),
      })),
      ...owed.filter((l) => l.at === savedAt).map(line),
    ];
    // A turn that began before the line was recorded may miss it; the next turn, within
    // SAVED_LINE_MS, sends it then.
    for (const out of outgoing) {
      if (out.savedAt !== undefined) {
        // Queued and recorded in one transaction (photonData.sendSaved).
        const result = await ctx.runMutation(internal.photonData.sendSaved, {
          ...turn,
          at: out.savedAt,
        });
        if (result === "stop") break;
        if (result === "sent") {
          savedQueued = true;
          if (out.rev !== undefined) savedRevs.add(out.rev);
        }
        continue;
      }
      // A YES that waited on a save is answered by that save's own Saved line once it went out:
      // not also told the save is still running, or that nothing is waiting. Another story's
      // line says nothing about this save. A lone YES with nothing waiting is answered by any.
      const ownLine = waitRev !== undefined && savedRevs.has(waitRev);
      if (out.text === LINES.stillSaving && ownLine) continue;
      if (
        out.text === LINES.nothingWaiting &&
        (afterSave ? ownLine : savedQueued && state.draft === null)
      )
        continue;
      // A reply the spent budget cannot pay for is skipped, not the ones after it that end a
      // save: those go out anyway (free).
      if (!free.has(out.text)) {
        if (spent) continue;
        if (!(await ctx.runMutation(internal.photonData.takeReply, { spaceId: args.spaceId }))) {
          spent = true;
          continue;
        }
      }
      const sent = await photon.sendMessage(ctx, {
        ...turn,
        content: { type: "text", format: "plain", text: out.text },
      });
      if (!sent.queued) break;
      // The "text it again" line is queued: the record of the story that ran out ends.
      if (out.text === LINES.pastItsDay && lostAt !== undefined)
        await ctx.runMutation(internal.photonData.noteLostSaid, {
          spaceId: args.spaceId,
          at: lostAt,
        });
      // The reply asking for YES on the stored reading: a YES counts once it was sent.
      if (out.states && sent.idempotencyKey !== undefined) {
        await ctx.runMutation(internal.photonData.markStated, {
          spaceId: args.spaceId,
          rev: state.rev,
          key: sent.idempotencyKey,
        });
      }
      if (out.text === CONSENT_LINE && sent.idempotencyKey !== undefined) {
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
 * Saves a taken draft on its corner and returns the reply that says how it went, and whether
 * the account was saved. A refused save puts the draft back for another YES; once the account
 * exists, nothing puts it back, so a later failure cannot lead to a second account.
 */
async function save(
  ctx: ActionCtx,
  spaceId: string,
  rev: number,
  room: "public" | "judge",
  draft: Draft,
): Promise<{ text: string; saved: boolean; accountId?: Id<"accounts">; lostAt?: number }> {
  const { cornerSlug: slug, fromLeg, movement } = draft;
  const keyHash = await threadKey(spaceId);
  if (keyHash === null || !slug) {
    console.error("photon save: not configured");
    return await refused(ctx, spaceId, rev, draft);
  }
  // decide() publishes only a draft whose reply stated both; the next YES reads it again.
  if (fromLeg === undefined || movement === undefined) {
    console.error("photon save: no stated reading");
    return await refused(ctx, spaceId, rev, draft);
  }
  let held: boolean;
  let accountId: Id<"accounts">;
  try {
    const { roomId } = await ctx.runMutation(api.rooms.open, {
      cornerSlug: slug,
      keyHash,
      kind: room,
    });
    const saved = await ctx.runMutation(internal.accounts.addFromThread, {
      roomId,
      keyHash,
      text: draft.words,
      // The reading the reply stated: the server refuses words that now read otherwise.
      fromLeg,
      movement,
      engine: "thread",
      consent: { publicCorner: true, storeWords: false, trainingDisclosed: false },
    });
    held = saved.held;
    accountId = saved.accountId;
  } catch (error) {
    // A refusal (rate limit, pause) or a failure: nothing was saved, so another YES may try.
    console.error(`photon save: ${error instanceof ConvexError ? "refused" : "failed"}`);
    return await refused(ctx, spaceId, rev, draft);
  }
  try {
    await ctx.runMutation(internal.photonData.markSaved, { spaceId });
  } catch {
    // The account is saved; only the count missed it.
    console.error("photon save: count failed");
  }
  const site = process.env.CONVEX_SITE_URL ?? "";
  const link = `${site}/c/${slug}${room === "judge" ? "?judge" : ""}`;
  const text = savedLine(slug, link, held, takeBackCode(accountId));
  return { text, saved: true, accountId };
}

/**
 * A save that did not happen: the draft goes back for another YES, unless its hold ended while
 * it saved, when the person is told to text it again.
 */
async function refused(ctx: ActionCtx, spaceId: string, rev: number, draft: Draft) {
  const back = await ctx.runMutation(internal.photonData.restoreDraft, { spaceId, rev, draft });
  return typeof back === "object"
    ? { text: LINES.pastItsDay, saved: false, lostAt: back.lostAt }
    : { text: LINES.couldNotSave, saved: false };
}

/** The thread's stand-in for a device key: stable per thread, and not the person's number. */
async function threadKey(spaceId: string): Promise<string | null> {
  const secret = process.env.SW_PHOTON_HMAC_KEY;
  return secret ? await handleKey(`space:${spaceId}`, secret) : null;
}

/**
 * TAKE BACK: takes back the stories the numbers name (photonData.takeBack) and returns the
 * one reply that says how it went; with no number, only how to do it. Null when a newer message
 * overtook the turn.
 */
async function takeBack(
  ctx: ActionCtx,
  spaceId: string,
  rev: number,
  messageIds: string[],
  codes: string[],
): Promise<string | null> {
  const keyHash = await threadKey(spaceId);
  if (codes.length === 0 || keyHash === null) {
    if (codes.length > 0) console.error("photon take back: not configured");
    const kept = await ctx.runMutation(internal.photonData.commit, { spaceId, rev, messageIds });
    if (!kept) return null;
    return codes.length === 0 ? LINES.takeBackHow : LINES.couldNotTakeBack;
  }
  try {
    const results = await ctx.runMutation(internal.photonData.takeBack, {
      spaceId,
      rev,
      messageIds,
      keyHash,
      codes,
    });
    if (results === "superseded") return null;
    return takeBackLine(results.map((result, i) => ({ code: codes[i]!, result })));
  } catch {
    console.error("photon take back: failed");
    return LINES.couldNotTakeBack;
  }
}

/** Whether the thread's newest saved story is on its corner or waiting to be checked. */
async function storyUp(ctx: ActionCtx, spaceId: string): Promise<boolean> {
  const keyHash = await threadKey(spaceId);
  if (keyHash === null) return false;
  try {
    return await ctx.runQuery(internal.accounts.storyUp, { keyHash });
  } catch {
    console.error("photon stop: story lookup failed");
    return false;
  }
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

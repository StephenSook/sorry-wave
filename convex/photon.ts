// Text it instead: a person texts what happened to a shared iMessage line, through Photon.
//
// convex/http.ts serves POST /api/photon/webhook (convex/photonWebhook.ts). It verifies each
// delivery with Photon's SDK, keeps no handle and no unscrubbed word, and only then hands the
// message to the @photon-ai/convex component, which queues the turn and sends the replies.
// convex/photonTurn.ts answers each turn; convex/photonSeats.ts gives out and releases seats.
//
// The component keeps PHOTON_API_KEY in its config table, so anyone with the deployment's
// dashboard can read it (SECURITY.md).

import { PhotonComponent } from "@photon-ai/convex";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { query } from "./_generated/server";

/** Replies of one turn go out at least this far apart, in order. */
const PACING_MS = 700;

export const photon: PhotonComponent = new PhotonComponent(components.photon, {
  onTurn: internal.photonTurn.respond,
  // A burst of texts is one turn: the newest message carries the others with it.
  mode: "collapse",
  pacingMs: PACING_MS,
});

/** The switch. Fails closed: only the exact value "1" turns Text it instead on. */
export function photonOn(): boolean {
  return process.env.SW_PHOTON === "1";
}

/** Whether the site offers Text it instead, so the panel shows only while it works. */
export const status = query({
  args: {},
  returns: v.object({ on: v.boolean() }),
  handler: async () => ({ on: photonOn() }),
});

/** Counted up to this many; /proof shows "or more" past it. */
const PROOF_COUNT_CAP = 10_000;

/**
 * For /proof: how many texts came in, how many voice notes AssemblyAI heard, and how many
 * accounts a YES saved. Never what was said.
 */
export const proof = query({
  args: {},
  returns: v.object({
    on: v.boolean(),
    messages: v.number(),
    voiceHeard: v.number(),
    threads: v.number(),
    saved: v.number(),
    cap: v.number(),
  }),
  handler: async (ctx) => {
    const messages = await ctx.db.query("photonMessages").take(PROOF_COUNT_CAP);
    const threads = await ctx.db.query("photonThreads").take(PROOF_COUNT_CAP);
    return {
      on: photonOn(),
      messages: messages.length,
      voiceHeard: messages.filter((m) => m.voiceState === "heard").length,
      threads: threads.length,
      saved: threads.reduce((sum, t) => sum + t.saved, 0),
      cap: PROOF_COUNT_CAP,
    };
  },
});

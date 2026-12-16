// Text it instead: voice notes. A voice note texted to the line is heard by AssemblyAI's
// pre-recorded speech-to-text, then its transcript and its uploaded audio are deleted there.
//
// photonData.receive holds a voice note back from its turn and schedules `hear`. `hear` takes
// the note's limits and its worst-case cost against the same daily cap as streaming voice,
// downloads the audio from Photon into memory, uploads it to AssemblyAI and starts a
// transcript. `poll` checks it in scheduled steps (no waiting inside an action), scrubs the
// words, deletes the transcript and the upload, and hands the note to its turn. Nothing here
// stores audio, and no log line holds a word: only the step and an HTTP status.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { dailySpendCapMicroUsd, paused, PHOTON_VOICE_MAX_MS } from "./limits";
import { photonOn } from "./photon";
import { failure, photonApi } from "./photonSeats";
import { scrubThread, voiceKeyterms } from "./photonText";

// The browser typecheck reaches this file through convex/_generated/api and has no Node
// types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

const API = "https://api.assemblyai.com";
export const VOICE_MODEL = "assemblyai-stt-3-7";
/**
 * Pre-recorded list prices per hour of audio, in US dollars, from AssemblyAI's pricing page
 * (read 2026-12-16): the model, and the keyterms add-on every request uses.
 */
export const VOICE_USD_PER_HOUR = { model: 0.21, keyterms: 0.05 } as const;
/** Larger downloads are refused: two minutes of a voice note is far smaller. */
export const VOICE_MAX_BYTES = 10 * 1024 * 1024;
/** Between checks on a running transcript, and how many checks before giving up. */
export const VOICE_POLL_MS = 2000;
export const VOICE_POLL_ATTEMPTS = 60;
/** A transcript recorded this long ago and not yet deleted is deleted by the sweep. */
export const VOICE_JOB_GRACE_MS = 10 * 60 * 1000;
/** Most transcripts and stuck notes one sweep handles; the next sweep takes the rest. */
const VOICE_SWEEP_BATCH = 50;
const UPSTREAM_TIMEOUT_MS = 30_000;

/**
 * The most one voice note can bill, in micro-dollars. AssemblyAI bills pre-recorded audio by
 * the second, and only the range up to `audio_end_at`, which every request caps at
 * PHOTON_VOICE_MAX_MS: two minutes at $0.26 an hour.
 */
export function voiceWorstCaseMicroUsd(): number {
  const perHour = VOICE_USD_PER_HOUR.model + VOICE_USD_PER_HOUR.keyterms;
  return Math.round(((PHOTON_VOICE_MAX_MS / 1000) * perHour * 1_000_000) / 3600);
}

/** A failed step: what may be logged is the step and a status, never a body. */
class VoiceStepError extends Error {
  constructor(
    readonly step: string,
    readonly status?: number,
  ) {
    super(`${step}${status === undefined ? "" : ` ${status}`}`);
    this.name = "VoiceStepError";
  }
}

async function call(
  apiKey: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: BodyInit,
  contentType?: string,
): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(`${API}${path}`, {
      method,
      headers: { authorization: apiKey, ...(contentType ? { "content-type": contentType } : {}) },
      ...(body !== undefined ? { body } : {}),
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** The request body for a voice note's transcript. Exported for the tests. */
export function transcriptRequest(uploadUrl: string) {
  return {
    audio_url: uploadUrl,
    speech_models: [VOICE_MODEL],
    keyterms_prompt: voiceKeyterms(),
    // Billing stops here on every note, whatever length it claims to be.
    audio_end_at: PHOTON_VOICE_MAX_MS,
  };
}

/** Sends one voice note to AssemblyAI and returns the transcript id. */
async function startTranscript(apiKey: string, audio: Blob): Promise<string> {
  const upload = await call(apiKey, "POST", "/v2/upload", audio, "application/octet-stream");
  if (!upload.ok) throw new VoiceStepError("upload", upload.status);
  const uploadUrl = ((await upload.json()) as { upload_url?: unknown }).upload_url;
  if (typeof uploadUrl !== "string") throw new VoiceStepError("upload");
  const created = await call(
    apiKey,
    "POST",
    "/v2/transcript",
    JSON.stringify(transcriptRequest(uploadUrl)),
    "application/json",
  );
  if (!created.ok) throw new VoiceStepError("transcript", created.status);
  const id = ((await created.json()) as { id?: unknown }).id;
  if (typeof id !== "string" || id === "") throw new VoiceStepError("transcript");
  return id;
}

/**
 * Deletes a transcript at AssemblyAI, which also deletes the audio uploaded for it, and drops
 * its row once AssemblyAI confirms. True when it is gone.
 */
async function erase(ctx: ActionCtx, apiKey: string, transcriptId: string): Promise<boolean> {
  try {
    const response = await call(apiKey, "DELETE", `/v2/transcript/${transcriptId}`);
    if (response.ok || response.status === 404) {
      await ctx.runMutation(internal.photonData.dropVoiceJob, { transcriptId });
      return true;
    }
    console.error(`photon voice: delete failed (HTTP ${response.status})`);
  } catch (error) {
    console.error(`photon voice: delete did not complete (${failure(error)})`);
  }
  return false;
}

export const hear = internalAction({
  args: { messageId: v.string() },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const apiKey = process.env.ASSEMBLYAI_API_KEY;
    const photon = photonApi();
    const cap = dailySpendCapMicroUsd();
    const open = photonOn() && !paused() && cap !== null && !!apiKey && photon !== null;
    const claim = await ctx.runMutation(internal.photonData.claimVoice, {
      messageId,
      costMicroUsd: voiceWorstCaseMicroUsd(),
      ...(open ? { capMicroUsd: cap } : {}),
    });
    if (!claim.go || !apiKey || photon === null) return null;

    // STOP, the off switch or a pause can land part way: check before each step that moves
    // the audio. STOP has already answered the note; the switch and the pause answer it busy.
    const stillWanted = async () => {
      if (!(await ctx.runQuery(internal.photonData.voiceWorking, { messageId }))) return false;
      if (photonOn() && !paused()) return true;
      await ctx.runMutation(internal.photonData.finishVoice, { messageId, outcome: "busy" });
      return false;
    };
    let transcriptId: string;
    try {
      const path = { id: photon.projectId, attachmentId: claim.attachmentId };
      const meta = await photon.client.projects.getAttachment({ path });
      if (!meta.contentType.startsWith("audio/") || meta.sizeBytes > VOICE_MAX_BYTES) {
        throw new VoiceStepError("attachment");
      }
      if (!(await stillWanted())) return null;
      const audio = await photon.client.projects.downloadAttachment({ path });
      if (audio.size === 0 || audio.size > VOICE_MAX_BYTES) throw new VoiceStepError("download");
      if (!(await stillWanted())) return null;
      transcriptId = await startTranscript(apiKey, audio);
    } catch (error) {
      const step = error instanceof VoiceStepError ? error.message : failure(error);
      console.error(`photon voice: not heard (${step})`);
      await ctx.runMutation(internal.photonData.finishVoice, { messageId, outcome: "failed" });
      return null;
    }
    try {
      await ctx.runMutation(internal.photonData.addVoiceJob, { transcriptId });
    } catch (error) {
      // Nothing would delete it later, so it goes now.
      console.error(`photon voice: not recorded (${failure(error)})`);
      await erase(ctx, apiKey, transcriptId);
      await ctx.runMutation(internal.photonData.finishVoice, { messageId, outcome: "failed" });
      return null;
    }
    await ctx.scheduler.runAfter(VOICE_POLL_MS, internal.photonVoice.poll, {
      messageId,
      transcriptId,
      attempt: 1,
    });
    return null;
  },
});

export const poll = internalAction({
  args: { messageId: v.string(), transcriptId: v.string(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { messageId, transcriptId, attempt }) => {
    const apiKey = process.env.ASSEMBLYAI_API_KEY;
    let status = "unknown";
    let text: unknown;
    if (apiKey) {
      try {
        const response = await call(apiKey, "GET", `/v2/transcript/${transcriptId}`);
        if (response.ok) {
          const body = (await response.json()) as { status?: unknown; text?: unknown };
          status = typeof body.status === "string" ? body.status : "unknown";
          text = body.text;
        } else {
          console.error(`photon voice: check failed (HTTP ${response.status})`);
        }
      } catch (error) {
        console.error(`photon voice: check did not complete (${failure(error)})`);
      }
    }
    if (status === "completed" || status === "error") {
      // The words exist only in this action from here: scrubbed, then the transcript goes.
      const words = status === "completed" && typeof text === "string" ? scrubThread(text) : "";
      if (apiKey) await erase(ctx, apiKey, transcriptId);
      await ctx.runMutation(internal.photonData.finishVoice, {
        messageId,
        ...(words !== "" ? { outcome: "heard" as const, words } : { outcome: "failed" as const }),
      });
      return null;
    }
    if (attempt >= VOICE_POLL_ATTEMPTS || !apiKey) {
      // Left for the sweep to delete once it finishes.
      await ctx.runMutation(internal.photonData.finishVoice, { messageId, outcome: "failed" });
      return null;
    }
    await ctx.scheduler.runAfter(VOICE_POLL_MS, internal.photonVoice.poll, {
      messageId,
      transcriptId,
      attempt: attempt + 1,
    });
    return null;
  },
});

/**
 * Every PHOTON_SWEEP_MINUTES (convex/crons.ts): deletes transcripts a hearing left behind,
 * and answers as failed any voice note whose hearing stopped part way.
 */
export const sweep = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const before = Date.now() - VOICE_JOB_GRACE_MS;
    await ctx.runMutation(internal.photonData.failStuckVoices, {
      before,
      limit: VOICE_SWEEP_BATCH,
    });
    const apiKey = process.env.ASSEMBLYAI_API_KEY;
    if (!apiKey) return null;
    const due = await ctx.runQuery(internal.photonData.voiceJobsDue, {
      before,
      limit: VOICE_SWEEP_BATCH,
    });
    for (const transcriptId of due) await erase(ctx, apiKey, transcriptId);
    return null;
  },
});

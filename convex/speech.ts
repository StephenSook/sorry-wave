// AssemblyAI streaming tokens. The browser never sees the API key: this action
// mints a short-lived token that can open Real-time STT and nothing else.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { calculateRateLimit } from "@convex-dev/rate-limiter";
import { action, internalMutation, query } from "./_generated/server";
import { dailySpendCapMicroUsd, paused, rateLimiter, SPEND_PERIOD_MS } from "./limits";
import { scheduleWatchdog, writableRoom } from "./rooms";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

export const TOKEN_URL = "https://token.assemblyai.com/v1/token";
export const SPEECH_MODEL = "assemblyai-stt-3-7-realtime";
const EXPIRES_IN_SECONDS = 60;
const MAX_SESSION_SECONDS = 180;
const UPSTREAM_TIMEOUT_MS = 5000;

/**
 * Streaming list prices per hour of audio, in US dollars, from AssemblyAI's
 * pricing page (read 2026-12-16): each streaming model, and each paid add-on a
 * session can switch on when it connects.
 */
export const PRICE_USD_PER_HOUR: Readonly<Record<string, number>> = {
  "assemblyai-stt-3-7-realtime": 0.3,
  "assemblyai-stt-3-7-realtime-agent": 0.45,
};
export const ADDON_USD_PER_HOUR: Readonly<Record<string, number>> = {
  prompt: 0.05,
  redact_pii: 0.12,
  voice_focus: 0.1,
  speaker_labels: 0.12,
};

/**
 * The most one token can bill, in micro-dollars. The token limits the session
 * to 180 s and to streaming, but the client picks the model and add-ons when it
 * connects, so each token is charged at the dearest model with every paid
 * add-on on: 180 s at $0.84 an hour.
 */
export function worstCaseMicroUsd(): number {
  const model = Math.max(...Object.values(PRICE_USD_PER_HOUR));
  const addons = Object.values(ADDON_USD_PER_HOUR).reduce((sum, p) => sum + p, 0);
  return Math.round((MAX_SESSION_SECONDS * (model + addons) * 1_000_000) / 3600);
}

// Products left out of `access` are not restricted, so every product but
// streaming is named and turned off.
const ACCESS = {
  tts: { enabled: false },
  speech_to_speech: { enabled: false },
  llm_gateway: { enabled: false },
  sync: { enabled: false },
  dictation: { enabled: false },
} as const;

const KEY_HASH = /^[0-9a-f]{32,64}$/;

export type MintResult =
  | {
      ok: true;
      token: string;
      expiresInSeconds: number;
      maxSessionSeconds: number;
      model: string;
    }
  | {
      ok: false;
      reason: "PAUSED" | "DEVICE_LIMIT" | "BUSY" | "DAILY_LIMIT" | "SPEND_LIMIT" | "UPSTREAM";
      retryAfterMs?: number;
    };

/** The answer, to the device that asked: a short-lived token, or why there is none. */
const mintResult = v.union(
  v.object({
    ok: v.literal(true),
    token: v.string(),
    expiresInSeconds: v.number(),
    maxSessionSeconds: v.number(),
    model: v.string(),
  }),
  v.object({
    ok: v.literal(false),
    reason: v.union(
      v.literal("PAUSED"),
      v.literal("DEVICE_LIMIT"),
      v.literal("BUSY"),
      v.literal("DAILY_LIMIT"),
      v.literal("SPEND_LIMIT"),
      v.literal("UPSTREAM"),
    ),
    retryAfterMs: v.optional(v.number()),
  }),
);

type Claim =
  | { ok: true }
  | {
      ok: false;
      reason: "DEVICE_LIMIT" | "BUSY" | "DAILY_LIMIT" | "SPEND_LIMIT";
      retryAfterMs: number;
    };

/**
 * Takes one mint from each limit, or none: every limit is checked before any
 * is spent, inside one transaction, so a refusal costs nothing. With a room, the
 * device must own it, and the room's watchdog is armed in the same transaction.
 */
export const claimMint = internalMutation({
  args: {
    keyHash: v.string(),
    capMicroUsd: v.number(),
    costMicroUsd: v.number(),
    roomId: v.optional(v.id("rooms")),
  },
  handler: async (ctx, { keyHash, capMicroUsd, costMicroUsd, roomId }): Promise<Claim> => {
    if (roomId !== undefined) await writableRoom(ctx, roomId, keyHash);
    // Every token is charged at its worst case, so the day's real spend stays under the cap.
    const spend = {
      count: costMicroUsd,
      config: { kind: "fixed window", rate: capMicroUsd, period: SPEND_PERIOD_MS },
    } as const;
    const checks = [
      ["mintPerDevice", "DEVICE_LIMIT", { key: keyHash }],
      ["mintGlobal", "BUSY", {}],
      ["mintDaily", "DAILY_LIMIT", {}],
      ["spendDaily", "SPEND_LIMIT", spend],
    ] as const;
    for (const [name, reason, opts] of checks) {
      const status = await rateLimiter.check(ctx, name, opts);
      if (!status.ok) return { ok: false, reason, retryAfterMs: Math.ceil(status.retryAfter) };
    }
    for (const [name, , opts] of checks) await rateLimiter.limit(ctx, name, opts);
    if (roomId !== undefined) await scheduleWatchdog(ctx, roomId, Date.now());
    return { ok: true };
  },
});

export const mintToken = action({
  args: { keyHash: v.string(), roomId: v.optional(v.id("rooms")) },
  returns: mintResult,
  handler: async (ctx, { keyHash, roomId }): Promise<MintResult> => {
    if (!KEY_HASH.test(keyHash)) {
      throw new ConvexError("keyHash must be 32 to 64 lowercase hex characters");
    }
    if (paused()) return { ok: false, reason: "PAUSED" };

    const capMicroUsd = dailySpendCapMicroUsd();
    if (capMicroUsd === null) {
      console.error("speech.mintToken: SW_DAILY_USD_CAP is not a positive number");
      return { ok: false, reason: "SPEND_LIMIT" };
    }

    const apiKey = process.env.ASSEMBLYAI_API_KEY;
    if (!apiKey) {
      console.error("speech.mintToken: ASSEMBLYAI_API_KEY is not set");
      return { ok: false, reason: "UPSTREAM" };
    }

    const claim = await ctx.runMutation(internal.speech.claimMint, {
      keyHash,
      capMicroUsd,
      costMicroUsd: worstCaseMicroUsd(),
      ...(roomId === undefined ? {} : { roomId }),
    });
    if (!claim.ok) return claim;

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { authorization: apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          product: "streaming",
          expires_in_seconds: EXPIRES_IN_SECONDS,
          max_session_duration_seconds: MAX_SESSION_SECONDS,
          access: ACCESS,
        }),
        signal: abort.signal,
      });
      if (!response.ok) {
        // Status only: the body could echo request details.
        console.error(`speech.mintToken: token request failed with HTTP ${response.status}`);
        return { ok: false, reason: "UPSTREAM" };
      }
      const body = (await response.json()) as { token?: unknown };
      if (typeof body.token !== "string" || body.token.length === 0) {
        console.error("speech.mintToken: token response had no token");
        return { ok: false, reason: "UPSTREAM" };
      }
      return {
        ok: true,
        token: body.token,
        expiresInSeconds: EXPIRES_IN_SECONDS,
        maxSessionSeconds: MAX_SESSION_SECONDS,
        model: SPEECH_MODEL,
      };
    } catch (error) {
      const kind = error instanceof Error ? error.name : "unknown";
      console.error(`speech.mintToken: token request did not complete (${kind})`);
      return { ok: false, reason: "UPSTREAM" };
    } finally {
      clearTimeout(timer);
    }
  },
});

/**
 * The /proof meter: voice sessions charged against the day's limits, and their
 * worst-case charge against SW_DAILY_USD_CAP, in the current one-day window. A
 * claimed token counts even if AssemblyAI then fails. No words, devices or times.
 */
export const usage = query({
  args: {},
  returns: v.object({
    sessions: v.number(),
    sessionLimit: v.number(),
    chargedMicroUsd: v.union(v.number(), v.null()),
    capMicroUsd: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => {
    // getValue returns the stored state; apply the clock so a past window reads as empty.
    const now = Date.now();
    const daily = await rateLimiter.getValue(ctx, "mintDaily");
    const left = calculateRateLimit(daily, daily.config, now).value;
    const capMicroUsd = dailySpendCapMicroUsd();
    let chargedMicroUsd: number | null = null;
    if (capMicroUsd !== null) {
      const config = { kind: "fixed window", rate: capMicroUsd, period: SPEND_PERIOD_MS } as const;
      const spend = await rateLimiter.getValue(ctx, "spendDaily", { config });
      chargedMicroUsd = capMicroUsd - calculateRateLimit(spend, spend.config, now).value;
    }
    return {
      sessions: daily.config.rate - left,
      sessionLimit: daily.config.rate,
      chargedMicroUsd,
      capMicroUsd,
    };
  },
});

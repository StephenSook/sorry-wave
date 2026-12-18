// The model street check: one spoken telling, read a second time by a language model through
// AssemblyAI's LLM Gateway, and kept only if convex/parse/gatewayCheck.ts finds every word
// it quotes in the turn. Off unless SW_GATEWAY=1. It never blocks the arrow: anything but a
// checked proposal inside GATEWAY_TIMEOUT_MS leaves the grammar's arrow as it is.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, query } from "./_generated/server";
import { dailySpendCapMicroUsd, paused, rateLimiter, SPEND_PERIOD_MS } from "./limits";
import { cornerLexicon } from "./parse/corners";
import {
  GATEWAY_TIMEOUT_MS,
  GATEWAY_URL,
  gatewayRequest,
  readProposal,
  requestWorstCaseMicroUsd,
  validateProposal,
} from "./parse/gatewayCheck";
import type { Maneuver } from "./parse/grammar";
import { maneuver } from "./schema";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

export { GATEWAY_TIMEOUT_MS };
const MAX_TEXT = 2000;
const KEY_HASH = /^[0-9a-f]{32,64}$/;

export type GatewayResult =
  | { ok: true; fromStreet: string; movement: Maneuver }
  | {
      ok: false;
      reason:
        | "OFF"
        | "PAUSED"
        | "DEVICE_LIMIT"
        | "BUSY"
        | "DAILY_LIMIT"
        | "SPEND_LIMIT"
        | "UPSTREAM"
        | "TIMEOUT"
        | "REFUSED";
      retryAfterMs?: number;
    };

/** The answer, to the device that asked: a street and a turn, or why there is none. */
const gatewayResult = v.union(
  v.object({ ok: v.literal(true), fromStreet: v.string(), movement: maneuver }),
  v.object({
    ok: v.literal(false),
    reason: v.union(
      v.literal("OFF"),
      v.literal("PAUSED"),
      v.literal("DEVICE_LIMIT"),
      v.literal("BUSY"),
      v.literal("DAILY_LIMIT"),
      v.literal("SPEND_LIMIT"),
      v.literal("UPSTREAM"),
      v.literal("TIMEOUT"),
      v.literal("REFUSED"),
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
 * Takes one check from every limit, or none: all are checked before any is spent. The
 * spend bucket is charged the worst case of this request (requestWorstCaseMicroUsd).
 */
export const claimCheck = internalMutation({
  args: { keyHash: v.string(), capMicroUsd: v.number(), microUsd: v.number() },
  handler: async (ctx, { keyHash, capMicroUsd, microUsd }): Promise<Claim> => {
    if (!Number.isInteger(microUsd) || microUsd < 1 || microUsd > capMicroUsd) {
      throw new ConvexError("microUsd must be a whole number from 1 to the cap");
    }
    const spend = {
      count: microUsd,
      config: { kind: "fixed window", rate: capMicroUsd, period: SPEND_PERIOD_MS },
    } as const;
    const checks = [
      ["gatewayPerDevice", "DEVICE_LIMIT", { key: keyHash }],
      ["gatewayGlobal", "BUSY", {}],
      ["gatewayDaily", "DAILY_LIMIT", {}],
      ["spendDaily", "SPEND_LIMIT", spend],
    ] as const;
    for (const [name, reason, opts] of checks) {
      const status = await rateLimiter.check(ctx, name, opts);
      if (!status.ok) return { ok: false, reason, retryAfterMs: Math.ceil(status.retryAfter) };
    }
    for (const [name, , opts] of checks) await rateLimiter.limit(ctx, name, opts);
    return { ok: true };
  },
});

/** The switch. Fails closed: only the exact value "1" turns the check on. */
function gatewayOn(): boolean {
  return process.env.SW_GATEWAY === "1";
}

/** Whether this deployment runs the check, so /about mentions the model only while it does. */
export const status = query({
  args: {},
  returns: v.object({ on: v.boolean() }),
  handler: async () => ({ on: gatewayOn() }),
});

export const check = action({
  args: { keyHash: v.string(), corner: v.string(), text: v.string() },
  returns: gatewayResult,
  handler: async (ctx, { keyHash, corner, text }): Promise<GatewayResult> => {
    // With the switch off, nothing below runs and no request leaves Convex.
    if (!gatewayOn()) return { ok: false, reason: "OFF" };
    if (!KEY_HASH.test(keyHash)) {
      throw new ConvexError("keyHash must be 32 to 64 lowercase hex characters");
    }
    const lexicon = cornerLexicon(corner);
    if (!lexicon) throw new ConvexError("Unknown corner");
    const said = text.trim();
    if (said.length === 0 || said.length > MAX_TEXT) {
      throw new ConvexError(`text must be 1 to ${MAX_TEXT} characters`);
    }
    if (paused()) return { ok: false, reason: "PAUSED" };
    const request = gatewayRequest(said, lexicon);
    const microUsd = requestWorstCaseMicroUsd(request);
    const capMicroUsd = dailySpendCapMicroUsd();
    // The limiter throws, rather than refuses, on a charge larger than the whole cap.
    if (capMicroUsd === null || capMicroUsd < microUsd) {
      return { ok: false, reason: "SPEND_LIMIT" };
    }
    const apiKey = process.env.ASSEMBLYAI_API_KEY;
    if (!apiKey) {
      console.error("gateway.check: ASSEMBLYAI_API_KEY is not set");
      return { ok: false, reason: "UPSTREAM" };
    }
    const claim = await ctx.runMutation(internal.gateway.claimCheck, {
      keyHash,
      capMicroUsd,
      microUsd,
    });
    if (!claim.ok) return claim;

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), GATEWAY_TIMEOUT_MS);
    try {
      const response = await fetch(GATEWAY_URL, {
        method: "POST",
        headers: { authorization: apiKey, "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: abort.signal,
      });
      if (!response.ok) {
        // Status only: the body could echo the turn.
        console.error(`gateway.check: HTTP ${response.status}`);
        return { ok: false, reason: "UPSTREAM" };
      }
      const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
      const checked = validateProposal(
        readProposal(body.choices?.[0]?.message?.content),
        said,
        lexicon,
      );
      if (!checked.ok) return { ok: false, reason: "REFUSED" };
      return { ok: true, fromStreet: checked.fromStreet, movement: checked.movement };
    } catch (error) {
      if (abort.signal.aborted) return { ok: false, reason: "TIMEOUT" };
      console.error(`gateway.check: ${error instanceof Error ? error.name : "unknown"}`);
      return { ok: false, reason: "UPSTREAM" };
    } finally {
      clearTimeout(timer);
    }
  },
});

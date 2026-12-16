// POST /api/photon/webhook: Photon's message.received deliveries (convex/photon.ts).
//
// Order matters. The signature is checked over the body exactly as received, before any field
// is read. Then the message is cleaned in memory: its words are scrubbed, every handle is left
// out, and its sender becomes an HMAC key. Only the cleaned copy is stored. Nothing here logs
// the body, the message or an error's text, because Convex keeps function logs.

import { verifyWebhook } from "@photon-ai/api";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { photonOn } from "./photon";
import { handleKey, normalizeHandle, sanitizeMessage, scrubThread, startsTurn } from "./photonText";

type Json = Record<string, unknown>;
const obj = (x: unknown): Json | undefined =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : undefined;
const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);

const reply = (status: number, text: string) => new Response(text, { status });

/** The webhook destination's API version, fixed when it was created in Photon. */
const API_VERSION = "2026-07-01";

export const webhook = httpAction(async (ctx, request) => {
  // Off: acknowledge and keep nothing, so Photon does not retry into a switched-off site.
  if (!photonOn()) return reply(200, "off");
  const secret = process.env.PHOTON_WEBHOOK_SECRET;
  const hmacSecret = process.env.SW_PHOTON_HMAC_KEY;
  if (!secret || !hmacSecret) {
    console.error("photon webhook: not configured");
    return reply(500, "not configured");
  }

  // Verified first, read after: a forged body is refused before any field of it is used.
  // Headers go in as a plain object, which is what the verifier reads.
  const body = await request.text();
  let envelope: { type: string; apiVersion: string };
  try {
    envelope = verifyWebhook(body, Object.fromEntries(request.headers), { secret });
  } catch {
    // A bad or old signature. Never echo the library's message or the body.
    return reply(401, "rejected");
  }
  if (envelope.type !== "message.received") return reply(200, "ignored");
  if (envelope.apiVersion !== API_VERSION) return reply(200, "unsupported version");
  let event: Json | undefined;
  try {
    event = obj(JSON.parse(body));
  } catch {
    return reply(200, "unreadable");
  }

  const message = obj(obj(event?.data)?.object);
  const messageId = str(message?.id);
  const spaceId = str(obj(message?.space)?.id);
  const platform = str(message?.platform);
  if (!message || !messageId || !spaceId || !platform) return reply(200, "unroutable");

  const sentBy = obj(message.sentBy);
  const receivedBy = obj(message.receivedBy);
  // Never answer our own line.
  if (str(sentBy?.id) !== undefined && str(sentBy?.id) === str(receivedBy?.id))
    return reply(200, "own");

  const clean = sanitizeMessage(message);
  if (!startsTurn(clean.kind)) return reply(200, "signal");
  const rawHandle = str(sentBy?.handle) ?? "";
  const senderKey = await handleKey(
    normalizeHandle(rawHandle) ?? rawHandle.trim().toLowerCase(),
    hmacSecret,
  );
  const words = clean.text === "" ? undefined : scrubThread(clean.text);

  try {
    await ctx.runMutation(internal.photonData.receive, {
      messageId,
      spaceId,
      platform,
      kind: clean.kind === "other" ? "attachment" : clean.kind,
      ...(words ? { words } : {}),
      ...(clean.voiceAttachmentId ? { voiceAttachmentId: clean.voiceAttachmentId } : {}),
      senderKey,
      ...(str(receivedBy?.id) ? { agentSenderId: str(receivedBy?.id) } : {}),
      ...(str(obj(message.space)?.kind) ? { spaceKind: str(obj(message.space)?.kind) } : {}),
      stored: clean.stored,
    });
  } catch {
    // Photon retries a 500, and the dedupe in receive makes the retry safe.
    console.error("photon webhook: store failed");
    return reply(500, "retry");
  }
  return reply(200, "ok");
});

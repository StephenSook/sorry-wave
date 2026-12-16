"use node";

import { WorkOS } from "@workos-inc/node";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { CLERK_RETRY_DELAYS as delays, rateLimiter } from "./limits";

declare const process: { env: Record<string, string | undefined> };

type Story = {
  metadata: {
    accountId: Id<"accounts">;
    slug: string;
    pile: Doc<"accounts">["pile"];
    parseVersion: number;
  };
  createdAt: number;
  status: Doc<"accounts">["status"];
  scrubbed: boolean;
};
type Clerk = { workos: WorkOS; organizationId: string };

function client(): Clerk {
  const organizationId = process.env.SW_CLERK_ORG_ID;
  const key = process.env.WORKOS_API_KEY;
  if (!organizationId || !key) throw new Error("Clerk unavailable");
  return { workos: new WorkOS(key, { timeout: 8000, maxRetries: 0 }), organizationId };
}

async function validate({ workos, organizationId }: Clerk, value: string) {
  const { apiKey } = await workos.apiKeys.createValidation({ value });
  if (apiKey?.owner.type !== "organization" || apiKey.owner.id !== organizationId) return null;
  return apiKey;
}

// WorkOS returns no event body. Use the same reference and event time on a
// retry, including when the first response was lost after WorkOS accepted it.
async function audit(
  ctx: ActionCtx,
  clerk: Clerk | null,
  actorId: string,
  story: Story | null,
  action: Doc<"clerkEvents">["action"],
  viaHttp = false,
): Promise<boolean> {
  const accountId = story?.metadata.accountId ?? null;
  const idempotencyKey = viaHttp ? crypto.randomUUID() : `${action}:${accountId}`;
  const event = { accountId, action, idempotencyKey, viaHttp };
  if (clerk) {
    try {
      await clerk.workos.auditLogs.createEvent(
        clerk.organizationId,
        {
          action,
          occurredAt: new Date(viaHttp || !story ? Date.now() : story.createdAt),
          actor: { type: "clerk", id: actorId },
          targets: [{ type: "story", id: accountId ?? "unknown" }],
          context: { location: "convex" },
          metadata: story?.metadata,
        },
        { idempotencyKey },
      );
    } catch {
      await ctx.runMutation(internal.clerkData.record, { ...event, outcome: "pending" });
      throw new Error("Clerk unavailable");
    }
  }
  // A failed send must never make the story visible, even for a moment.
  return ctx.runMutation(internal.clerkData.record, {
    ...event,
    outcome: clerk ? "sent" : "bypass",
  });
}

const runClerk = internalAction({
  args: { accountId: v.id("accounts"), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { accountId, attempt = 0 }): Promise<null> => {
    const mode = process.env.SW_CLERK_MODE;
    if (mode !== "workos" && mode !== "bypass") return null;
    const story: Story | null = await ctx.runQuery(internal.clerkData.story, { story: accountId });
    if (story?.status !== "pending") return null;
    try {
      const clerk = mode === "workos" ? client() : null;
      const value = process.env.SW_CLERK_KEY;
      const key = clerk && value ? await validate(clerk, value) : null;
      const actor = key?.id ?? "unverified";
      if (clerk && !key?.permissions.includes("story:scrub")) {
        await audit(ctx, clerk, actor, story, "story.publish_refused");
        return null;
      }
      if (!story.scrubbed) {
        if (!(await ctx.runMutation(internal.clerkData.prepareScrub, { accountId }))) return null;
        if (!(await audit(ctx, clerk, actor, story, "story.scrubbed"))) return null;
      }
      const publish = !clerk || key?.permissions.includes("story:publish");
      const action = publish ? "story.published" : "story.publish_refused";
      if (!(await audit(ctx, clerk, actor, story, action)) && publish) {
        // WorkOS recorded "published" but the row did not change. Correct the log
        // only when the owner's removal won, not when another run published first.
        const after: Story | null = await ctx.runQuery(internal.clerkData.story, {
          story: accountId,
        });
        if (after?.status === "removed")
          await audit(ctx, clerk, actor, story, "story.publish_refused");
      }
    } catch {
      // Never log a provider exception: it could contain a credential.
      if (attempt < delays.length) {
        await ctx.scheduler.runAfter(delays[attempt], internal.clerk.process, {
          accountId,
          attempt: attempt + 1,
        });
      }
    }
    return null;
  },
});

export { runClerk as process };

const operations = {
  scrub: "story.scrubbed",
  publish: "story.published",
  takedown: "story.taken_down",
} as const;
type Operation = keyof typeof operations;
type Reply = { status: number; body: { error: string } | { ok: true } };
const failure = (status: number, error: string) => ({ status, body: { error } });
const unavailable = failure(503, "clerk_unreachable");

function permission(key: { permissions: string[] } | null, operation: Operation) {
  if (!key) return failure(403, "clerk_key_revoked");
  const required = "story:" + operation;
  if (!key.permissions.includes(required)) return failure(403, "missing " + required);
  return null;
}

export const route = internalAction({
  args: {
    operation: v.union(v.literal("scrub"), v.literal("publish"), v.literal("takedown")),
    bearer: v.string(),
    story: v.string(),
  },
  returns: v.object({
    status: v.number(),
    body: v.union(v.object({ ok: v.literal(true) }), v.object({ error: v.string() })),
  }),
  handler: async (ctx, { operation, bearer, story }): Promise<Reply> => {
    const missing = failure(401, "missing_credential");
    // Local bypass applies only to scheduled saves, never to a bearer.
    if (process.env.SW_CLERK_MODE !== "workos") return bearer ? unavailable : missing;
    try {
      const clerk = client();
      const key = bearer ? await validate(clerk, bearer) : null;
      const actor = key?.id ?? "unverified";
      const denied = bearer ? permission(key, operation) : missing;
      // Only a validated key of this organization can write an audit event that
      // names a story. Anyone else gets the refusal and nothing is recorded.
      if (denied && (operation !== "publish" || !key)) return denied;
      const target: Story | null = await ctx.runQuery(internal.clerkData.story, { story });
      const conflict = failure(409, "story_not_ready");
      const refuse = async (reply: Reply) => {
        if (operation === "publish")
          await audit(ctx, clerk, actor, target, "story.publish_refused", true);
        return reply;
      };
      if (denied) return await refuse(denied);
      if (!target) return await refuse(failure(404, "story_not_found"));
      const required = operation === "takedown" ? "published" : "pending";
      if (target.status !== required || (operation === "publish" && !target.scrubbed))
        return await refuse(conflict);
      if (!(await audit(ctx, clerk, actor, target, operations[operation], true)))
        return await refuse(conflict);
      return { status: 200, body: { ok: true } };
    } catch {
      return unavailable;
    }
  },
});

const demoAnswer = v.object({
  status: v.number(),
  body: v.object({ error: v.string() }),
  validation: v.string(),
});

// A grant would reach the route's missing-story check. Never select a real
// story or dispatch an audit for a demonstration.
function describePublish(key: { permissions: string[] } | null) {
  const denied = permission(key, "publish");
  return {
    ...(denied ?? failure(404, "story_not_found")),
    validation: !key ? "invalid" : denied ? "valid, " + denied.body.error : "valid",
  };
}

async function tryKey(value: string | undefined) {
  if (process.env.SW_CLERK_MODE === "workos" && value) {
    try {
      return describePublish(await validate(client(), value));
    } catch {
      // Report only the route's response. Provider errors may contain secrets.
    }
  }
  return { ...unavailable, validation: "unavailable" };
}

export const demoRefusal = action({
  args: {},
  returns: v.object({ revoked: demoAnswer, scoped: demoAnswer, testBackend: v.boolean() }),
  handler: async (ctx) => {
    await rateLimiter.limit(ctx, "clerkDemo", { throws: true });
    const testBackend = process.env.SW_CLERK_MODE === "bypass";
    const revoked = testBackend
      ? describePublish(null)
      : await tryKey(process.env.SW_CLERK_KEY_REVOKED);
    const scoped = testBackend
      ? describePublish({ permissions: ["story:scrub"] })
      : await tryKey(process.env.SW_CLERK_KEY_SCOPED);
    return { revoked, scoped, testBackend };
  },
});

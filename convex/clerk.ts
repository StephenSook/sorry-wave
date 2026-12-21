"use node";

import { WorkOS } from "@workos-inc/node";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { CLERK_RETRY_DELAYS as delays, rateLimiter } from "./limits";

// Not the typed env from _generated/server: this file runs in Node, where Convex gives
// process.env a new object on every call and the typed one keeps the first, so a changed
// variable would not be seen.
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

/**
 * workos: the clerk holds an organization API key. agent: the clerk is a WorkOS Agent Auth
 * agent with a blueprint, and each run mints its own short-lived token. bypass: local tests.
 */
type Mode = "workos" | "agent" | "bypass";
function mode(): Mode | null {
  const m = process.env.SW_CLERK_MODE;
  return m === "workos" || m === "agent" || m === "bypass" ? m : null;
}

/** In agent mode, `blueprintId` is the clerk's blueprint; in API-key mode it is null. */
type Clerk = { workos: WorkOS; organizationId: string; blueprintId: string | null };

function client(): Clerk {
  const organizationId = process.env.SW_CLERK_ORG_ID;
  const key = process.env.WORKOS_API_KEY;
  const agent = mode() === "agent";
  const blueprintId = agent ? process.env.SW_CLERK_BLUEPRINT_ID : null;
  if (!organizationId || !key || (agent && !blueprintId)) throw new Error("Clerk unavailable");
  return {
    workos: new WorkOS(key, { timeout: 8000, maxRetries: 0 }),
    organizationId,
    blueprintId: blueprintId ?? null,
  };
}

/** What WorkOS granted a credential, or the code it refused it with. */
type Grant = { id: string; permissions: string[] };
type Checked = { grant: Grant } | { refused: string };
const grantOf = (checked: Checked | null) => (checked && "grant" in checked ? checked.grant : null);

async function checkKey({ workos, organizationId }: Clerk, value: string): Promise<Checked> {
  const { apiKey } = await workos.apiKeys.createValidation({ value });
  if (apiKey?.owner.type !== "organization" || apiKey.owner.id !== organizationId)
    return { refused: "clerk_key_revoked" };
  return { grant: { id: apiKey.id, permissions: apiKey.permissions } };
}

type AgentValidation = {
  organization_id: string;
  agent_instance_id: string;
  permissions: string[];
};

// WorkOS answers a token it refuses with HTTP 400 and a stable code, such as
// session_revoked. Any other failure, including an unknown blueprint, is an outage.
// Only the code is kept: the provider error itself could contain a credential.
function refusalCode(error: unknown): { refused: string } | null {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  return status === 400 && typeof code === "string" && /^[a-z_]{1,40}$/.test(code)
    ? { refused: code }
    : null;
}

async function checkAgent(
  { workos, organizationId }: Clerk,
  blueprintId: string,
  token: string,
): Promise<Checked> {
  const answer = await workos
    .post<AgentValidation>(
      `/agents/blueprints/${encodeURIComponent(blueprintId)}/tokens/validate`,
      { agent_access_token: token },
    )
    .then(({ data }) => ({ data }), refusalCode);
  if (!answer) throw new Error("Clerk unavailable");
  if ("refused" in answer) return answer;
  const { data } = answer;
  if (data.organization_id !== organizationId) return { refused: "wrong_organization" };
  return { grant: { id: data.agent_instance_id, permissions: data.permissions } };
}

function check(clerk: Clerk, value: string, blueprintId = clerk.blueprintId) {
  return blueprintId ? checkAgent(clerk, blueprintId, value) : checkKey(clerk, value);
}

/** An autonomous session for the clerk agent in its organization. Revoke it when done. */
async function mint(clerk: Clerk, blueprintId: string, intent: string) {
  const token = await clerk.workos.agents.mintToken({
    agentBlueprintId: blueprintId,
    type: "autonomous",
    organizationId: clerk.organizationId,
    intent,
  });
  return { token: token.accessToken, session: token.agentInstanceSessionId };
}

// Revoking is cleanup. The blueprint caps a session at an hour and a token at
// 5 minutes, so a failed revoke must never fail the clerk's work.
async function revoke(clerk: Clerk, session: string | null) {
  if (!session) return;
  try {
    await clerk.workos.agents.revokeInstanceSession(session);
  } catch {
    // Never log a provider exception: it could contain a credential.
  }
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
    const current = mode();
    if (!current) return null;
    const story: Story | null = await ctx.runQuery(internal.clerkData.story, { story: accountId });
    if (story?.status !== "pending") return null;
    let clerk: Clerk | null = null;
    let session: string | null = null;
    try {
      clerk = current === "bypass" ? null : client();
      let value = process.env.SW_CLERK_KEY;
      if (clerk?.blueprintId) {
        // The agent gets its own token for this run, and WorkOS checks that token
        // the same way it checks one presented to the clerk's HTTP routes.
        ({ token: value, session } = await mint(clerk, clerk.blueprintId, "corner clerk run"));
      }
      const key = grantOf(clerk && value ? await check(clerk, value) : null);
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
    } finally {
      if (clerk) await revoke(clerk, session);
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

function permission(checked: Checked, operation: Operation) {
  if ("refused" in checked) return failure(403, checked.refused);
  const required = "story:" + operation;
  if (!checked.grant.permissions.includes(required)) return failure(403, "missing " + required);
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
    const current = mode();
    if (current !== "workos" && current !== "agent") return bearer ? unavailable : missing;
    try {
      const clerk = client();
      const checked = bearer ? await check(clerk, bearer) : null;
      const key = grantOf(checked);
      const actor = key?.id ?? "unverified";
      const denied = checked ? permission(checked, operation) : missing;
      // Only a credential WorkOS validated for this organization can write an
      // audit event that names a story. Anyone else gets the refusal and nothing
      // is recorded.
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
type DemoAnswer = { status: number; body: { error: string }; validation: string };
const notChecked: DemoAnswer = { ...unavailable, validation: "unavailable" };

// A grant would reach the route's missing-story check. Never select a real
// story or dispatch an audit for a demonstration.
function describePublish(checked: Checked): DemoAnswer {
  const denied = permission(checked, "publish");
  return {
    ...(denied ?? failure(404, "story_not_found")),
    validation:
      "refused" in checked
        ? checked.refused === "clerk_key_revoked"
          ? "invalid"
          : "invalid, " + checked.refused
        : denied
          ? "valid, " + denied.body.error
          : "valid",
  };
}

async function tryKey(value: string | undefined): Promise<DemoAnswer> {
  if (mode() === "workos" && value) {
    try {
      return describePublish(await check(client(), value));
    } catch {
      // Report only the route's response. Provider errors may contain secrets.
    }
  }
  return notChecked;
}

// The revoked answer is live: a fresh agent session, valid when WorkOS first
// checks it, then revoked, then checked again. The scoped answer comes from a
// second blueprint that may scrub but not publish.
async function agentRevoked(clerk: Clerk): Promise<DemoAnswer> {
  if (!clerk.blueprintId) return notChecked;
  const { token, session } = await mint(clerk, clerk.blueprintId, "proof page revoke demo");
  let live: string | null = session;
  try {
    const before = await check(clerk, token);
    await clerk.workos.agents.revokeInstanceSession(session);
    live = null;
    const answer = describePublish(await check(clerk, token));
    if (!grantOf(before)) return answer;
    return { ...answer, validation: "valid until revoked, then " + answer.validation };
  } finally {
    await revoke(clerk, live);
  }
}

async function agentScoped(clerk: Clerk): Promise<DemoAnswer> {
  const blueprintId = process.env.SW_CLERK_BLUEPRINT_SCOPED;
  if (!blueprintId) return notChecked;
  const { token, session } = await mint(clerk, blueprintId, "proof page scope demo");
  try {
    return describePublish(await check(clerk, token, blueprintId));
  } finally {
    await revoke(clerk, session);
  }
}

async function agentDemo(): Promise<{ revoked: DemoAnswer; scoped: DemoAnswer }> {
  let clerk: Clerk;
  try {
    clerk = client();
  } catch {
    return { revoked: notChecked, scoped: notChecked };
  }
  const settle = (p: Promise<DemoAnswer>) => p.catch(() => notChecked);
  const [revoked, scoped] = await Promise.all([
    settle(agentRevoked(clerk)),
    settle(agentScoped(clerk)),
  ]);
  return { revoked, scoped };
}

export const demoRefusal = action({
  args: {},
  returns: v.object({ revoked: demoAnswer, scoped: demoAnswer, testBackend: v.boolean() }),
  handler: async (ctx) => {
    await rateLimiter.limit(ctx, "clerkDemo", { throws: true });
    const current = mode();
    if (current === "agent") return { ...(await agentDemo()), testBackend: false };
    const testBackend = current === "bypass";
    const revoked = testBackend
      ? describePublish({ refused: "clerk_key_revoked" })
      : await tryKey(process.env.SW_CLERK_KEY_REVOKED);
    const scoped = testBackend
      ? describePublish({ grant: { id: "test", permissions: ["story:scrub"] } })
      : await tryKey(process.env.SW_CLERK_KEY_SCOPED);
    return { revoked, scoped, testBackend };
  },
});

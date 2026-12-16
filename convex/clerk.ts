"use node";

import { WorkOS } from "@workos-inc/node";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, type ActionCtx } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

const delays = [5000, 30000, 120000, 600000];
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
  story: Story,
  action: Doc<"clerkEvents">["action"],
): Promise<boolean> {
  const { accountId } = story.metadata;
  const idempotencyKey = `${action}:${accountId}`;
  const event = { accountId, action, idempotencyKey };
  if (clerk) {
    try {
      await clerk.workos.auditLogs.createEvent(
        clerk.organizationId,
        {
          action,
          occurredAt: new Date(story.createdAt),
          actor: { type: "clerk", id: actorId },
          targets: [{ type: "story", id: accountId }],
          context: { location: "convex" },
          metadata: story.metadata,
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
      await audit(ctx, clerk, actor, story, publish ? "story.published" : "story.publish_refused");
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

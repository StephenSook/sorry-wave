// TEST DATA only. All credentials, stories and WorkOS replies are invented.
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { PARSE_VERSION } from "./accounts";
import schema from "./schema";
import crons from "./crons";
import { modules } from "./test.setup";

const { validate, send, mint, revokeSession, agentPost } = vi.hoisted(() => ({
  validate: vi.fn(),
  send: vi.fn(),
  mint: vi.fn(),
  revokeSession: vi.fn(),
  agentPost: vi.fn(),
}));
vi.mock("@workos-inc/node", () => ({
  WorkOS: class {
    apiKeys = { createValidation: validate };
    auditLogs = { createEvent: send };
    agents = { mintToken: mint, revokeInstanceSession: revokeSession };
    post = agentPost;
  },
}));
const keyHash = "a".repeat(64);
const ALL = ["story:scrub", "story:publish", "story:takedown"];
const agentGrant = (permissions = ALL, org = "test-org") => ({
  data: { valid: true, organization_id: org, agent_instance_id: "test-agent", permissions },
});
// WorkOS refuses a token with HTTP 400 and a stable code; the SDK throws it.
const refusal = (status: number, code: string) =>
  Object.assign(new Error("test refusal"), { status, code });
function agentMode() {
  vi.stubEnv("SW_CLERK_MODE", "agent");
  vi.stubEnv("SW_CLERK_BLUEPRINT_ID", "test-blueprint");
  vi.stubEnv("SW_CLERK_BLUEPRINT_SCOPED", "test-scoped");
}
const validatePath = (blueprint: string) => `/agents/blueprints/${blueprint}/tokens/validate`;
const slug = "chi-halsted-roosevelt";
const valid = (
  permissions = ["story:scrub", "story:publish", "story:takedown"],
  org = "test-org",
) => ({
  apiKey: { id: "test-clerk", owner: { type: "organization", id: org }, permissions },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("SW_CLERK_MODE", "workos");
  vi.stubEnv("WORKOS_API_KEY", "test-environment");
  vi.stubEnv("SW_CLERK_ORG_ID", "test-org");
  vi.stubEnv("SW_CLERK_KEY", "test-clerk-value");
  validate.mockReset().mockResolvedValue(valid());
  send.mockReset().mockResolvedValue(undefined);
  mint.mockReset().mockImplementation(async ({ agentBlueprintId }) => ({
    accessToken: "test-token-" + agentBlueprintId,
    agentInstanceSessionId: "test-session-" + agentBlueprintId,
  }));
  revokeSession.mockReset().mockResolvedValue({ status: "revoked" });
  agentPost.mockReset().mockResolvedValue(agentGrant());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function save(kind: "public" | "judge" = "public", publicCorner = true) {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const roomId = await t.run(async (ctx) => {
    const cornerId = await ctx.db.insert("corners", {
      slug,
      title: "Test corner",
      city: "Chicago",
      radiusM: 40,
      sourceKind: "arrows",
      legs: [
        { legId: "roosevelt-e", name: "West Roosevelt Road", bearingDeg: 89.1 },
        { legId: "halsted-s", name: "South Halsted Street", bearingDeg: 178.8 },
        { legId: "roosevelt-w", name: "West Roosevelt Road", bearingDeg: 268.8 },
        { legId: "halsted-n", name: "South Halsted Street", bearingDeg: 359.1 },
      ],
      snapshotSha256: "0".repeat(64),
      windowStart: "2020-01-01",
      windowEnd: "2020-02-01",
      attribution: [],
      judgeDoor: true,
    });
    return ctx.db.insert("rooms", { cornerId, kind, keyHash, expiresAt: Date.now() + 1000000 });
  });
  const { accountId } = await t.mutation(api.accounts.add, {
    roomId,
    keyHash,
    fromLeg: "roosevelt-w",
    engine: "typed",
    text: "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.",
    consent: { publicCorner, storeWords: true, trainingDisclosed: true },
  });
  return {
    t,
    accountId,
    row: () => t.run((ctx) => ctx.db.get("accounts", accountId)),
    events: () => t.run((ctx) => ctx.db.query("clerkEvents").collect()),
    tick: async (ms = 0) => {
      vi.advanceTimersByTime(ms);
      await t.finishInProgressScheduledFunctions();
    },
  };
}

it.each(["public", "judge"] as const)(
  "holds %s until validated and preserves only safe audit fields",
  async (kind) => {
    const { t, accountId, row, events, tick } = await save(kind);
    expect((await row())?.status).toBe("pending");
    expect(
      await t.query(api.accounts.matches, {
        cornerSlug: slug,
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        pile: kind,
      }),
    ).toEqual([]);
    await t.run((ctx) =>
      ctx.db.patch("accounts", accountId, { wordsKept: "moonstone 312-555-0123" }),
    );
    let atScrub;
    send.mockImplementationOnce(async () => {
      atScrub = (await row())?.wordsKept;
    });
    await tick();
    expect(atScrub).toBe("moonstone [phone]");
    expect(validate).toHaveBeenCalledWith({ value: "test-clerk-value" });
    expect(await row()).toMatchObject({ status: "published", wordsKept: "moonstone [phone]" });
    const ledger = await events();
    expect(ledger.map((e) => e.action)).toEqual(["story.scrubbed", "story.published"]);
    expect(send).toHaveBeenCalledTimes(2);
    for (const [i, e] of ledger.entries()) {
      expect(e).toMatchObject({
        accountId,
        outcome: "sent",
        at: expect.any(Number),
        idempotencyKey: expect.any(String),
      });
      expect(send).toHaveBeenNthCalledWith(
        i + 1,
        "test-org",
        {
          actor: { id: "test-clerk", type: "clerk" },
          targets: [{ id: accountId, type: "story" }],
          context: { location: expect.any(String) },
          action: e.action,
          occurredAt: expect.any(Date),
          metadata: { accountId, slug, pile: kind, parseVersion: PARSE_VERSION },
        },
        { idempotencyKey: e.idempotencyKey },
      );
    }
    expect(JSON.stringify([send.mock.calls, ledger])).not.toMatch(
      /moonstone|phone|312-555|test-clerk-value/,
    );
    await t.action(internal.clerk.process, { accountId });
    expect(send).toHaveBeenCalledTimes(2);
  },
);

it.each([undefined, "typo"])("fails closed for mode %s", async (mode) => {
  vi.stubEnv("SW_CLERK_MODE", mode);
  const { tick, row } = await save();
  await tick();
  expect((await row())?.status).toBe("pending");
  expect(validate).not.toHaveBeenCalled();
});
it.each([
  ["revoked", { apiKey: null }, 0],
  ["another organization", valid(undefined, "elsewhere"), 0],
  ["missing scrub", valid(["story:publish"]), 0],
  ["missing publish", valid(["story:scrub"]), 1],
] as const)("refuses %s", async (_, response, scrubs) => {
  validate.mockResolvedValue(response);
  const { tick, row, events } = await save();
  await tick();
  expect((await row())?.status).toBe("pending");
  expect((await events()).map((e) => e.action)).toEqual([
    ...(scrubs ? ["story.scrubbed"] : []),
    "story.publish_refused",
  ]);
  expect(send.mock.calls.at(-1)?.[1].action).toBe("story.publish_refused");
});
it("stops after four delayed retries on validation outage", async () => {
  validate.mockRejectedValue(new Error("test outage"));
  const { tick, row } = await save();
  await tick();
  for (const [i, delay] of [5000, 30000, 120000, 600000].entries()) {
    await tick(delay - 1);
    expect(validate).toHaveBeenCalledTimes(i + 1);
    await tick(1);
  }
  await tick(3600000);
  expect(validate).toHaveBeenCalledTimes(5);
  expect((await row())?.status).toBe("pending");
});
it("keeps publication pending on audit failure and reuses the reference", async () => {
  send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("test 503"));
  const { tick, row, events } = await save();
  await tick();
  expect((await row())?.status).toBe("pending");
  expect((await events()).at(-1)?.outcome).toBe("pending");
  await tick(5000);
  expect((await row())?.status).toBe("published");
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2]).toEqual(send.mock.calls[1]);
});
it("does not resurrect a story removed while publication is in flight", async () => {
  const { t, tick, row, accountId, events } = await save();
  send.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    await t.mutation(api.accounts.removeMine, { accountId, keyHash });
  });
  await tick();
  expect((await row())?.status).toBe("removed");
  expect((await row())?.wordsKept).toBeUndefined();
  // WorkOS accepted "published" before the removal landed, so the log gets a correction.
  expect(send.mock.calls.map((c) => c[1].action)).toEqual([
    "story.scrubbed",
    "story.published",
    "story.publish_refused",
  ]);
  expect((await events()).map((e) => [e.action, e.outcome])).toEqual([
    ["story.scrubbed", "sent"],
    ["story.published", "superseded"],
    ["story.publish_refused", "sent"],
  ]);
});
it("sends no correction when another run published the story first", async () => {
  const { t, tick, row, accountId } = await save();
  send.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    await t.run((ctx) => ctx.db.patch("accounts", accountId, { status: "published" }));
  });
  await tick();
  expect((await row())?.status).toBe("published");
  expect(send.mock.calls.map((c) => c[1].action)).toEqual(["story.scrubbed", "story.published"]);
});
it("runs the clerk sweep every 10 minutes", () => {
  expect(crons.crons["clerk sweep"]).toEqual({
    name: "sentryCron:clerkSweep",
    args: [{}],
    schedule: { type: "interval", minutes: 10 },
  });
});
it("retries the least-retried stale stories first, so stuck ones cannot block the rest", async () => {
  validate.mockRejectedValue(new Error("test outage"));
  const { t, tick, accountId } = await save();
  await tick();
  // The oldest story has already been swept three times; twenty newer ones never were.
  const copies = await t.run(async (ctx) => {
    const row = await ctx.db.get("accounts", accountId);
    if (!row) throw new Error("no row");
    await ctx.db.patch("accounts", accountId, { clerkSweeps: 3 });
    const fields = Object.fromEntries(
      Object.entries(row).filter(([name]) => !name.startsWith("_")),
    ) as Omit<typeof row, "_id" | "_creationTime">;
    return Promise.all(
      Array.from({ length: 20 }, () => ctx.db.insert("accounts", { ...fields, clerkSweeps: 0 })),
    );
  });
  await tick(3600000);
  expect(await t.mutation(internal.clerkData.sweepPending, {})).toBe(20);
  const swept = (id: typeof accountId) =>
    t.run(async (ctx) => (await ctx.db.get("accounts", id))?.clerkSweeps);
  expect(await swept(accountId)).toBe(3);
  expect(await Promise.all(copies.map(swept))).toEqual(Array(20).fill(1));
});
it("sweeps a story that missed every retry, one attempt per sweep", async () => {
  validate.mockRejectedValue(new Error("test outage"));
  const { t, tick, row } = await save();
  await tick();
  for (const delay of [5000, 30000, 120000, 600000]) await tick(delay);
  expect(validate).toHaveBeenCalledTimes(5);
  const sweep = () => t.mutation(internal.clerkData.sweepPending, {});
  // Its own retries ended a moment ago: not stale yet.
  expect(await sweep()).toBe(0);
  await tick(5 * 60_000 + 1);
  expect(await sweep()).toBe(1);
  await tick();
  expect(validate).toHaveBeenCalledTimes(6);
  // A swept attempt that fails starts no new retry chain.
  await tick(3600000);
  expect(validate).toHaveBeenCalledTimes(6);
  validate.mockResolvedValue(valid());
  expect(await sweep()).toBe(1);
  await tick();
  expect((await row())?.status).toBe("published");
  expect(await sweep()).toBe(0);
});
it("marks both local steps bypass and leaves private stories alone", async () => {
  vi.stubEnv("SW_CLERK_MODE", "bypass");
  const s = await save();
  await s.tick();
  expect((await s.row())?.status).toBe("published");
  expect((await s.events()).map((e) => e.outcome)).toEqual(["bypass", "bypass"]);
  const p = await save("public", false);
  await p.tick();
  expect((await p.row())?.status).toBe("scrubbed");
  expect(await p.events()).toEqual([]);
  expect(validate).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

type Saved = Awaited<ReturnType<typeof save>>;
async function post(s: Saved, op: string, bearer = "test-bearer", story: string = s.accountId) {
  const response = await s.t.fetch("/clerk/" + op, {
    method: "POST",
    headers: bearer ? { Authorization: "Bearer " + bearer } : {},
    body: story ? JSON.stringify({ story }) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

it.each(["scrub", "publish", "takedown"])("checks each %s credential before acting", async (op) => {
  const s = await save();
  const before = await s.row();
  expect(await post(s, op, "")).toEqual({ status: 401, body: { error: "missing_credential" } });
  expect(validate).not.toHaveBeenCalled();
  validate.mockResolvedValueOnce({ apiKey: null });
  expect(await post(s, op, "not-a-key")).toEqual({
    status: 403,
    body: { error: "clerk_key_revoked" },
  });
  // No credential, or one WorkOS does not accept: nothing reaches the audit log.
  expect(await s.events()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  validate.mockResolvedValueOnce(valid([]));
  expect(await post(s, op)).toEqual({ status: 403, body: { error: "missing story:" + op } });
  expect(await post(s, op, "test-bearer", "unknown-words")).toMatchObject({ status: 404 });
  expect(await s.row()).toEqual(before);
  const events = await s.events();
  expect(events).toHaveLength(op === "publish" ? 2 : 0);
  expect(send).toHaveBeenCalledTimes(events.length);
  for (const [i, e] of events.entries()) {
    expect(e.action).toBe("story.publish_refused");
    expect(send.mock.calls[i][2]).toEqual({ idempotencyKey: e.idempotencyKey });
  }
  expect(new Set(events.map((e) => e.idempotencyKey)).size).toBe(events.length);
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/unknown-words|not-a-key|test-bearer|almost/);
});
it.each(["scrub", "publish", "takedown"])(
  "%s leaves all rows alone on validation 503",
  async (op) => {
    const s = await save();
    const before = await s.row();
    validate.mockRejectedValueOnce(new Error("test outage"));
    expect(await post(s, op)).toEqual({ status: 503, body: { error: "clerk_unreachable" } });
    expect(await s.row()).toEqual(before);
    expect(await s.events()).toEqual([]);
  },
);
it("scrubs, publishes and takes down with separate permissions and audit references", async () => {
  const s = await save();
  await s.t.run((ctx) =>
    ctx.db.patch("accounts", s.accountId, { wordsKept: "moonstone 312-555-0111" }),
  );
  for (const op of ["scrub", "publish", "takedown"]) {
    validate.mockResolvedValueOnce(valid(["story:" + op]));
    expect(await post(s, op)).toMatchObject({ status: 200 });
    expect(validate).toHaveBeenLastCalledWith({ value: "test-bearer" });
    const row = await s.row();
    expect(row?.status).toBe(
      op === "scrub" ? "pending" : op === "publish" ? "published" : "removed",
    );
    expect(row?.wordsKept).toBe(op === "takedown" ? undefined : "moonstone [phone]");
  }
  const events = await s.events();
  expect(events.map((e) => e.action)).toEqual([
    "story.scrubbed",
    "story.published",
    "story.taken_down",
  ]);
  expect(events.map((e) => e.idempotencyKey)).toEqual(
    send.mock.calls.map((c) => c[2].idempotencyKey),
  );
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/moonstone|phone|312-555|test-bearer/);
  await s.tick();
  expect((await s.row())?.status).toBe("removed");
});
it("will not publish before the scrub or publish a private or held story", async () => {
  const s = await save();
  expect((await post(s, "publish")).status).toBe(409);
  for (const status of ["held", "scrubbed", "removed"] as const) {
    await s.t.run((ctx) => ctx.db.patch("accounts", s.accountId, { status }));
    expect((await post(s, "scrub")).status).toBe(409);
    expect((await post(s, "publish")).status).toBe(409);
    expect((await s.row())?.status).toBe(status);
  }
});
it("preserves the story on a failed HTTP audit", async () => {
  const s = await save();
  await s.t.run((ctx) =>
    ctx.db.patch("accounts", s.accountId, { wordsKept: "moonstone 312-555-0111" }),
  );
  const before = await s.row();
  send.mockRejectedValueOnce(new Error("test 503"));
  expect(await post(s, "scrub")).toEqual({ status: 503, body: { error: "clerk_unreachable" } });
  expect(await s.row()).toEqual(before);
});
it("refuses an overlong story id before checking the credential", async () => {
  const s = await save();
  expect(await post(s, "publish", "test-bearer", "j".repeat(65))).toEqual({
    status: 400,
    body: { error: "story_too_long" },
  });
  expect(validate).not.toHaveBeenCalled();
});
it("limits even missing credentials to 60 a minute across routes", async () => {
  const s = await save();
  for (let i = 0; i < 60; i++) expect((await post(s, "scrub", "")).status).toBe(401);
  expect((await post(s, "publish", "")).status).toBe(429);
  vi.setSystemTime(Date.now() + 60001);
  expect((await post(s, "scrub", "")).status).toBe(401);
});

const refusals = {
  revoked: { status: 403, body: { error: "clerk_key_revoked" }, validation: "invalid" },
  scoped: {
    status: 403,
    body: { error: "missing story:publish" },
    validation: "valid, missing story:publish",
  },
};
it("checks revoked then scoped on demand without changing stories or audit rows", async () => {
  vi.stubEnv("SW_CLERK_KEY_REVOKED", "test-revoked");
  vi.stubEnv("SW_CLERK_KEY_SCOPED", "test-scoped");
  const s = await save();
  const before = await s.row();
  validate.mockResolvedValueOnce({ apiKey: null }).mockResolvedValueOnce(valid(["story:scrub"]));
  expect(await s.t.action(api.clerk.demoRefusal, {})).toEqual({ ...refusals, testBackend: false });
  expect(validate.mock.calls).toEqual([[{ value: "test-revoked" }], [{ value: "test-scoped" }]]);
  expect(await s.row()).toEqual(before);
  expect(await s.events()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});
it("reports real outages and unexpected grants without attempting a publish", async () => {
  vi.stubEnv("SW_CLERK_KEY_REVOKED", "test-revoked");
  vi.stubEnv("SW_CLERK_KEY_SCOPED", "test-scoped");
  const s = await save();
  validate.mockRejectedValueOnce(new Error("test 503"));
  expect(await s.t.action(api.clerk.demoRefusal, {})).toMatchObject({
    revoked: { status: 503, validation: "unavailable" },
    scoped: { status: 404, validation: "valid" },
  });
  expect(send).not.toHaveBeenCalled();
});
it("labels the local test backend and limits the demo to ten per minute", async () => {
  vi.stubEnv("SW_CLERK_MODE", "bypass");
  const s = await save();
  for (let i = 0; i < 10; i++)
    expect(await s.t.action(api.clerk.demoRefusal, {})).toEqual({ ...refusals, testBackend: true });
  await expect(s.t.action(api.clerk.demoRefusal, {})).rejects.toThrow();
  vi.setSystemTime(Date.now() + 60001);
  expect(await s.t.action(api.clerk.demoRefusal, {})).toEqual({ ...refusals, testBackend: true });
  expect(validate).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(await s.events()).toEqual([]);
});

it("runs a save as an agent: its own token, checked by WorkOS, revoked after", async () => {
  agentMode();
  const { row, events, tick } = await save();
  await tick();
  expect(mint).toHaveBeenCalledExactlyOnceWith({
    agentBlueprintId: "test-blueprint",
    type: "autonomous",
    organizationId: "test-org",
    intent: "corner clerk run",
  });
  expect(agentPost).toHaveBeenCalledExactlyOnceWith(validatePath("test-blueprint"), {
    agent_access_token: "test-token-test-blueprint",
  });
  expect(validate).not.toHaveBeenCalled();
  expect((await row())?.status).toBe("published");
  expect((await events()).map((e) => e.action)).toEqual(["story.scrubbed", "story.published"]);
  for (const call of send.mock.calls)
    expect(call[1].actor).toEqual({ id: "test-agent", type: "clerk" });
  expect(revokeSession).toHaveBeenCalledExactlyOnceWith("test-session-test-blueprint");
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/test-token/);
});
it.each([
  [
    "a revoked session",
    () => agentPost.mockRejectedValue(refusal(400, "session_revoked")),
    "unverified",
  ],
  [
    "another organization",
    () => agentPost.mockResolvedValue(agentGrant(ALL, "elsewhere")),
    "unverified",
  ],
  [
    "no scrub permission",
    () => agentPost.mockResolvedValue(agentGrant(["story:publish"])),
    "test-agent",
  ],
])("as an agent, refuses %s and still revokes the session", async (_, arrange, actor) => {
  agentMode();
  arrange();
  const { row, events, tick } = await save();
  await tick();
  expect((await row())?.status).toBe("pending");
  expect((await events()).map((e) => e.action)).toEqual(["story.publish_refused"]);
  expect(send.mock.calls[0][1].actor.id).toBe(actor);
  expect(revokeSession).toHaveBeenCalledExactlyOnceWith("test-session-test-blueprint");
});
it.each([
  ["mint fails", () => mint.mockRejectedValue(new Error("test outage"))],
  ["the blueprint is gone", () => agentPost.mockRejectedValue(refusal(404, "entity_not_found"))],
  ["validation times out", () => agentPost.mockRejectedValue(new Error("test timeout"))],
  ["a 400 with a malformed code", () => agentPost.mockRejectedValue(refusal(400, "Not A Code!"))],
  [
    "a 400 with no code",
    () => agentPost.mockRejectedValue(Object.assign(new Error("test refusal"), { status: 400 })),
  ],
])("as an agent, retries when %s and records nothing", async (_, arrange) => {
  agentMode();
  arrange();
  const { row, events, tick } = await save();
  await tick();
  await tick(5000);
  expect(mint).toHaveBeenCalledTimes(2);
  expect((await row())?.status).toBe("pending");
  expect(await events()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});
it("as an agent, keeps a story pending when no blueprint is set", async () => {
  agentMode();
  vi.stubEnv("SW_CLERK_BLUEPRINT_ID", "");
  const { row, tick } = await save();
  await tick();
  expect((await row())?.status).toBe("pending");
  expect(mint).not.toHaveBeenCalled();
  expect(revokeSession).not.toHaveBeenCalled();
});
it("as an agent, checks a presented agent token on the HTTP routes", async () => {
  agentMode();
  const s = await save();
  agentPost.mockRejectedValueOnce(refusal(400, "session_revoked"));
  expect(await post(s, "publish", "test-agent-token")).toEqual({
    status: 403,
    body: { error: "session_revoked" },
  });
  agentPost.mockRejectedValueOnce(refusal(400, "invalid_agent_access_token"));
  expect(await post(s, "scrub", "not-a-key")).toEqual({
    status: 403,
    body: { error: "invalid_agent_access_token" },
  });
  agentPost.mockResolvedValueOnce(agentGrant(ALL, "elsewhere"));
  expect(await post(s, "scrub", "test-agent-token")).toEqual({
    status: 403,
    body: { error: "wrong_organization" },
  });
  agentPost.mockRejectedValueOnce(refusal(404, "entity_not_found"));
  expect(await post(s, "scrub", "test-agent-token")).toEqual({
    status: 503,
    body: { error: "clerk_unreachable" },
  });
  // A refused token writes nothing, so it cannot fill the audit log.
  expect(await s.events()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  agentPost.mockResolvedValueOnce(agentGrant(["story:scrub"]));
  expect(await post(s, "scrub", "test-agent-token")).toMatchObject({ status: 200 });
  expect(agentPost).toHaveBeenLastCalledWith(validatePath("test-blueprint"), {
    agent_access_token: "test-agent-token",
  });
  expect(send.mock.calls.at(-1)?.[1].actor).toEqual({ id: "test-agent", type: "clerk" });
  expect(mint).not.toHaveBeenCalled();
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/test-agent-token|not-a-key/);
});
it("as an agent, shows a live revoke and a scrub-only agent without touching stories", async () => {
  agentMode();
  const s = await save();
  const before = await s.row();
  const revoked = new Set<string>();
  revokeSession.mockImplementation(async (session: string) => {
    revoked.add(session);
    return { status: "revoked" };
  });
  agentPost.mockImplementation(async (path: string, { agent_access_token: token }) => {
    if (token === "test-token-test-scoped") return agentGrant(["story:scrub"]);
    if (revoked.has("test-session-test-blueprint")) throw refusal(400, "session_revoked");
    return agentGrant();
  });
  expect(await s.t.action(api.clerk.demoRefusal, {})).toEqual({
    revoked: {
      status: 403,
      body: { error: "session_revoked" },
      validation: "valid until revoked, then invalid, session_revoked",
    },
    scoped: {
      status: 403,
      body: { error: "missing story:publish" },
      validation: "valid, missing story:publish",
    },
    testBackend: false,
  });
  expect(agentPost.mock.calls.map(([path]) => path).sort()).toEqual(
    [
      validatePath("test-blueprint"),
      validatePath("test-blueprint"),
      validatePath("test-scoped"),
    ].sort(),
  );
  expect(revokeSession.mock.calls.map(([id]) => id).sort()).toEqual([
    "test-session-test-blueprint",
    "test-session-test-scoped",
  ]);
  expect(await s.row()).toEqual(before);
  expect(await s.events()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});
it("as an agent, answers unavailable when WorkOS cannot mint", async () => {
  agentMode();
  const s = await save();
  mint.mockRejectedValue(new Error("test outage"));
  const answer = { status: 503, body: { error: "clerk_unreachable" }, validation: "unavailable" };
  expect(await s.t.action(api.clerk.demoRefusal, {})).toEqual({
    revoked: answer,
    scoped: answer,
    testBackend: false,
  });
  expect(revokeSession).not.toHaveBeenCalled();
});

it("limits status to the owner and distinguishes private, pending, scrubbed and published", async () => {
  const s = await save();
  const status = (key = keyHash) =>
    s.t.query(api.clerkData.status, { accountId: s.accountId, keyHash: key });
  await expect(status("b".repeat(64))).rejects.toThrow(/WRONG_KEY/);
  expect(await status()).toBe("pending");
  await post(s, "scrub");
  expect(await status()).toBe("scrubbed");
  await post(s, "publish");
  expect(await status()).toBe("published");
  const p = await save("public", false);
  expect(await p.t.query(api.clerkData.status, { accountId: p.accountId, keyHash })).toBeNull();
});

it("shows pending on a publication outage and projects only the five latest public event fields", async () => {
  const s = await save();
  for (let i = 0; i < 4; i++) {
    validate.mockResolvedValueOnce(valid(["story:scrub"]));
    expect(await post(s, "publish")).toMatchObject({ status: 403 });
    vi.setSystemTime(Date.now() + 1000);
  }
  send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("test outage"));
  await s.tick(1);
  expect(await s.t.query(api.clerkData.status, { accountId: s.accountId, keyHash })).toBe(
    "pending",
  );
  const events = await s.events();
  expect(events).toHaveLength(6);
  expect(await s.t.query(api.clerkData.recent, {})).toEqual({
    mode: "workos",
    pending: true,
    events: events
      .slice(-5)
      .reverse()
      .map(({ action, outcome }) => ({ action, outcome })),
  });
  await s.tick(5001);
  expect((await s.t.query(api.clerkData.recent, {})).pending).toBe(false);
});

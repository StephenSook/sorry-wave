// Text it instead, end to end: Photon's signed webhook, the thread, YES, STOP, the opt-in
// action and the sweep. Photon's API is a stubbed fetch, so every request it would get is
// recorded and checked. TEST DATA: the phone numbers and emails here are planted to prove they
// are never stored, returned or logged.

import { createHmac, randomBytes } from "node:crypto";
import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import photonTest from "@photon-ai/convex/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { PHOTON_HOLD_MS, PHOTON_PENDING_MS, PHOTON_REPLIES_PER_HOUR, PHOTON_SEATS } from "./limits";
import { CONSENT_LINE, E164_ANYWHERE, LINES } from "./photonText";
import schema from "./schema";
import { modules } from "./test.setup";

const NOW = new Date("2026-12-16T15:00:00Z").getTime();
const GA = "ga-chastain-frey";
const GA_SHA = "42badfed6105fdeb3a82710a4acc511762cba54654a4db284ac0abd231217fbd";

const PROJECT = "pho_prj_test";
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;
const LINE = "+14045550100";
const HANDLE = "+16785550123";
const EMAIL_HANDLE = "planted.person@example.com";
const AGENT = "usr_line";
const PERSON = "usr_person";
const SPACE = "spc_1";
const KEY = "a".repeat(64);
/** Everything that must never appear in a row, a result, a request we make, or a log line. */
const PLANTED = [HANDLE, "6785550123", EMAIL_HANDLE];
/** TEST DATA. Places on one approach only: chastain-e, right onto frey-nw. */
const SAID =
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the " +
  "crosswalk because I couldn't see them. Call me at 678-555-0123.";

interface Sent {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}
let sent: Sent[] = [];
let logged: string[] = [];
/** The status Photon answers an assignment create with. */
let createStatus = 201;

function assignment(id: string, released = false) {
  return {
    id,
    assignedPhoneNumber: LINE,
    handle: HANDLE,
    optIn: { state: "pending" },
    platform: "imessage",
    projectId: PROJECT,
    createdAt: new Date(NOW).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    ...(released ? { releasedAt: new Date(NOW).toISOString() } : {}),
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function photonApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname;
  const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
  sent.push({
    method: request.method,
    path,
    body: text === "" ? null : JSON.parse(text),
    headers: Object.fromEntries(request.headers),
  });
  const assignments = `/v1/projects/${PROJECT}/platforms/imessage/assignments`;
  if (request.method === "POST" && path === assignments) {
    return createStatus === 201
      ? json(201, assignment(`asg_${sent.length}`))
      : json(createStatus, { code: "INTERNAL", message: `failed for ${HANDLE}` });
  }
  if (path.startsWith(`${assignments}/`)) {
    const id = path.slice(assignments.length + 1);
    return json(200, assignment(id, request.method === "DELETE"));
  }
  if (request.method === "POST" && path === `/v1/projects/${PROJECT}/messages`) {
    return new Response("", { status: 202 });
  }
  return json(404, { code: "NOT_FOUND" });
}

function setup(withPhoton = true) {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  if (withPhoton) photonTest.register(t);
  return t;
}
type T = ReturnType<typeof setup>;

async function seedGeorgia(t: T) {
  const { keyListSha256 } = await import("../data/record-checks.mjs");
  await t.mutation(internal.seed.upsertCorner, {
    slug: GA,
    city: "Kennesaw, GA",
    radiusM: 40,
    legs: [
      { legId: "chastain-e", name: "Chastain Road", bearingDeg: 68.2 },
      { legId: "barrett-lakes-se", name: "Barrett Lakes Boulevard", bearingDeg: 149.3 },
      { legId: "chastain-sw", name: "Chastain Road", bearingDeg: 234.8 },
      { legId: "frey-nw", name: "Frey Road", bearingDeg: 319.2 },
    ],
    snapshotSha256: GA_SHA,
    windowStart: "2023-12-18",
    windowEnd: "2026-11-17",
    retrievedAt: "2026-12-16T01:12:30Z",
    rowCount: 0,
    keysSha256: await keyListSha256([]),
  });
  await t.mutation(internal.seed.finishRecords, {
    slug: GA,
    snapshotSha256: GA_SHA,
    sourceKeys: [],
  });
}

let nextId = 0;
/** A received iMessage, shaped as Photon sends it, from HANDLE to our line. */
function message(content: Record<string, unknown>, handle = HANDLE) {
  nextId += 1;
  return {
    id: `msg_${nextId}`,
    platform: "imessage",
    projectId: PROJECT,
    status: "received",
    content,
    sentBy: { id: PERSON, handle, kind: "user", platform: "imessage", details: { handle } },
    receivedBy: { id: AGENT, handle: LINE, kind: "agent", platform: "imessage" },
    space: { id: SPACE, kind: "direct", platform: "imessage", participantIds: [PERSON, AGENT] },
    metadata: { senderHandle: handle },
    createdAt: new Date(NOW).toISOString(),
  };
}
const text = (words: string, handle = HANDLE) =>
  message({ type: "text", format: "plain", text: words }, handle);

/** A message.received delivery, signed the Standard Webhooks way with SECRET. */
function delivery(object: unknown, eventId = `evt_${nextId}`, secret = SECRET) {
  const body = JSON.stringify({
    id: eventId,
    type: "message.received",
    apiVersion: "2026-07-01",
    createdAt: new Date(NOW).toISOString(),
    data: { object },
  });
  const ts = Math.floor(Date.now() / 1000).toString();
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const sig = createHmac("sha256", key).update(`${eventId}.${ts}.${body}`).digest("base64");
  return {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "webhook-id": eventId,
      "webhook-timestamp": ts,
      "webhook-signature": `v1,${sig}`,
    },
  };
}

async function deliver(t: T, init: ReturnType<typeof delivery>) {
  const response = await t.fetch("/photon/webhook", init);
  await settle(t);
  return response;
}

/**
 * Runs the turn and its paced sends: 40 seconds in one-second steps. Not runAllTimers, which
 * would also fire a room's 24-hour expiry while the turn that opened it is still running.
 */
async function settle(t: T) {
  for (let i = 0; i < 40; i++) {
    vi.advanceTimersByTime(1000);
    await t.finishInProgressScheduledFunctions();
  }
}

/** The text of every reply the thread asked Photon to send, in order. */
function replies(): string[] {
  return sent
    .filter((s) => s.path === `/v1/projects/${PROJECT}/messages`)
    .map((s) => (s.body as { content: { text: string } }).content.text);
}

/** Every row of every app table, as one string. */
async function everything(t: T): Promise<string> {
  const tables = Object.keys(schema.tables) as (keyof typeof schema.tables)[];
  const rows = await t.run(async (ctx) => {
    const out: unknown[] = [];
    for (const table of tables) out.push(await ctx.db.query(table).collect());
    return out;
  });
  return JSON.stringify(rows);
}

/** The component's stored messages for the space, as one string. */
async function componentMessages(t: T): Promise<string> {
  const { components } = await import("./_generated/api");
  return JSON.stringify(
    await t.query(components.photon.inbound.listMessages, { spaceId: SPACE, limit: 100 }),
  );
}

function expectNoneOf(haystack: string) {
  for (const p of PLANTED) expect(haystack).not.toContain(p);
  // Every "+"-prefixed phone number found must be our own line, which is public.
  const numbers = haystack.match(new RegExp(`\\+${E164_ANYWHERE.source.slice(3)}`, "g")) ?? [];
  expect(numbers.filter((n) => n !== LINE)).toEqual([]);
}

beforeEach(() => {
  vi.stubEnv("SW_CLERK_MODE", "bypass");
  vi.stubEnv("SW_PHOTON", "1");
  vi.stubEnv("PHOTON_PROJECT_ID", PROJECT);
  vi.stubEnv("PHOTON_API_KEY", "pho_sk_test");
  vi.stubEnv("PHOTON_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("SW_PHOTON_HMAC_KEY", "test-hmac-secret");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(Math, "random").mockReturnValue(0);
  sent = [];
  logged = [];
  createStatus = 201;
  vi.stubGlobal("fetch", photonApi);
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "));
    });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the leak scan", () => {
  it("fails on a planted number, digits only or E.164, and passes our own line", () => {
    expect(() => expectNoneOf(`{"h":"${HANDLE}"}`)).toThrow();
    expect(() => expectNoneOf(`{"h":"6785550123"}`)).toThrow();
    expect(() => expectNoneOf(`{"h":"+442071234567"}`)).toThrow();
    expect(() => expectNoneOf(`{"h":"${EMAIL_HANDLE}"}`)).toThrow();
    expect(() => expectNoneOf(`{"line":"${LINE}","t":1797433200000.5}`)).not.toThrow();
  });
});

describe("photon webhook", () => {
  it("refuses a bad signature and stores nothing", async () => {
    const t = setup();
    const response = await deliver(
      t,
      delivery(text(SAID), "evt_bad", `whsec_${randomBytes(24).toString("base64")}`),
    );
    expect(response.status).toBe(401);
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("does nothing while the switch is off", async () => {
    vi.stubEnv("SW_PHOTON", "");
    const t = setup();
    const response = await deliver(t, delivery(text(SAID)));
    expect(response.status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("never answers its own line", async () => {
    const t = setup();
    const own = { ...text("hello"), sentBy: { id: AGENT, handle: LINE, kind: "agent" } };
    await deliver(t, delivery(own));
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("a thread gets at most PHOTON_REPLIES_PER_HOUR replies an hour", async () => {
    const t = setup();
    const taken = [];
    for (let i = 0; i <= PHOTON_REPLIES_PER_HOUR; i++) {
      taken.push(await t.mutation(internal.photonData.takeReply, { spaceId: SPACE }));
    }
    expect(taken.filter(Boolean)).toHaveLength(PHOTON_REPLIES_PER_HOUR);
    expect(taken.at(-1)).toBe(false);
    // Another thread has its own budget.
    expect(await t.mutation(internal.photonData.takeReply, { spaceId: "spc_2" })).toBe(true);
  });

  it("ignores read receipts and reactions", async () => {
    const t = setup();
    await deliver(t, delivery(message({ type: "reaction", reaction: "love", messageId: "x" })));
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toEqual([]);
    expect(replies()).toEqual([]);
  });
});

describe("photon thread", () => {
  it("reads what happened, states facts only, and keeps no handle", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));

    const out = replies();
    expect(out[0]).toBe(CONSENT_LINE);
    expect(out[1]).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
    // The reply states parsed facts, never the person's words.
    expect(out[1]).not.toMatch(/crosswalk|almost hit|see them/i);
    // Replies go from our line, into the person's space.
    const send = sent.find((s) => s.path.endsWith("/messages"))!;
    expect(send.body).toMatchObject({ spaceId: SPACE, senderId: AGENT });

    const rows = await t.run((ctx) => ctx.db.query("photonMessages").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.words).toBeDefined();
    expect(rows[0]!.words).not.toContain("555-0123");
    expectNoneOf(await everything(t));
    expectNoneOf(await componentMessages(t));
    expectNoneOf(JSON.stringify(sent.map((s) => s.body)));
    expectNoneOf(logged.join("\n"));
  });

  it("publishes nothing without a YES", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    expect(await t.run((ctx) => ctx.db.query("accounts").collect())).toEqual([]);
  });

  it("a redelivered message is stored once and answered once", async () => {
    const t = setup();
    await seedGeorgia(t);
    const once = delivery(text(SAID), "evt_same");
    await deliver(t, once);
    const after = replies().length;
    const again = await deliver(t, once);
    expect(again.status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toHaveLength(1);
    expect(replies()).toHaveLength(after);
  });

  it("YES puts it on the corner once, as a thread account, and drops the words", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));

    const accounts = await t.run((ctx) => ctx.db.query("accounts").collect());
    expect(logged).toEqual([]);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      engine: "thread",
      fromLeg: "chastain-e",
      movement: "RIGHT",
    });
    expect(replies().at(-1)).toMatch(new RegExp(`/c/${GA}$`));

    const rows = await t.run((ctx) => ctx.db.query("photonMessages").collect());
    expect(rows.every((r) => r.words === undefined)).toBe(true);

    // A second YES finds nothing waiting.
    await deliver(t, delivery(text("yes")));
    expect(await t.run((ctx) => ctx.db.query("accounts").collect())).toHaveLength(1);
    expect(replies().at(-1)).toBe(LINES.nothingWaiting);
    expect(await t.query(api.photon.proof, {})).toEqual({
      on: true,
      messages: 3,
      threads: 1,
      published: 1,
      cap: 10_000,
    });
    expectNoneOf(await everything(t));
  });

  it("asks which corner when the words name none, and a number picks it", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text("A car turned right and almost hit me.")));
    expect(replies().at(-1)).toMatch(/^Which corner\? 1 Chastain and Frey/);
    await deliver(t, delivery(text("1")));
    // Right with no street heard: more than one approach fits, so it asks which way.
    expect(replies().at(-1)).toMatch(/Which way were they coming\? 1 From the /);
    await deliver(t, delivery(text("1")));
    expect(replies().at(-1)).toBe("Reply YES to put it on Chastain and Frey.");
  });

  it("STOP deletes held words and releases the seat", async () => {
    const t = setup();
    await seedGeorgia(t);
    expect(
      await t.action(api.photonSeats.optIn, {
        handle: "678 555 0123",
        keyHash: KEY,
        room: "public",
      }),
    ).toMatchObject({ ok: true, line: LINE });
    await deliver(t, delivery(text(SAID)));
    const seat = (await t.run((ctx) => ctx.db.query("photonSeats").collect()))[0]!;
    expect(seat).toMatchObject({ state: "active", spaceId: SPACE });

    await deliver(t, delivery(text("STOP")));
    expect(replies().at(-1)).toBe(LINES.stopped);
    const rows = await t.run((ctx) => ctx.db.query("photonMessages").collect());
    expect(rows.every((r) => r.words === undefined)).toBe(true);
    const thread = (await t.run((ctx) => ctx.db.query("photonThreads").collect()))[0]!;
    expect(thread.draft).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get("photonSeats", seat._id)))!.state).toBe("released");
    expect(
      sent.some((s) => s.method === "DELETE" && s.path.endsWith(`/${seat.assignmentId}`)),
    ).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("accounts").collect())).toEqual([]);
  });

  it("a voice note gets a typed-words reply and nothing is downloaded", async () => {
    const t = setup();
    await deliver(t, delivery(message({ type: "voice", attachmentId: "att_1" })));
    expect(replies().at(-1)).toBe(LINES.voiceSoon);
    expect(sent.some((s) => s.path.includes("/attachments/"))).toBe(false);
  });

  it("a failure to store logs fixed words only and asks Photon to retry", async () => {
    // No component registered, so the hand-off to its queue throws.
    const t = setup(false);
    const response = await t.fetch("/photon/webhook", delivery(text(SAID)));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("retry");
    expect(logged).toEqual(["photon webhook: store failed"]);
    expect(await t.run((ctx) => ctx.db.query("photonMessages").collect())).toEqual([]);
  });
});

describe("photon seats", () => {
  it("opt-in returns only the line, stores only an HMAC, and reuses the seat", async () => {
    const t = setup();
    const first = await t.action(api.photonSeats.optIn, {
      handle: "(678) 555-0123",
      keyHash: KEY,
      room: "public",
    });
    expect(first).toEqual({ ok: true, line: LINE, waiting: true });
    const create = sent.find((s) => s.method === "POST")!;
    expect(create.body).toEqual({ handle: HANDLE });
    expect(create.headers["idempotency-key"]).toBeDefined();

    const again = await t.action(api.photonSeats.optIn, {
      handle: "+16785550123",
      keyHash: KEY,
      room: "public",
    });
    expect(again).toEqual(first);
    expect(sent.filter((s) => s.method === "POST")).toHaveLength(1);
    const seats = await t.run((ctx) => ctx.db.query("photonSeats").collect());
    expect(seats).toHaveLength(1);
    expect(seats[0]!.handleKey).toMatch(/^[0-9a-f]{64}$/);
    expectNoneOf(await everything(t));
  });

  it("accepts an email handle", async () => {
    const t = setup();
    expect(
      await t.action(api.photonSeats.optIn, {
        handle: "Planted.Person@Example.com",
        keyHash: KEY,
        room: "public",
      }),
    ).toMatchObject({ ok: true });
    expect(sent[0]!.body).toEqual({ handle: EMAIL_HANDLE });
    expectNoneOf(await everything(t));
  });

  it("refuses a malformed number without calling Photon", async () => {
    const t = setup();
    expect(
      await t.action(api.photonSeats.optIn, { handle: "12345", keyHash: KEY, room: "public" }),
    ).toEqual({ ok: false, reason: "BAD_NUMBER" });
    expect(sent).toEqual([]);
  });

  it("a Photon failure logs no number and holds no seat", async () => {
    const t = setup();
    createStatus = 500;
    const out = await t.action(api.photonSeats.optIn, {
      handle: HANDLE,
      keyHash: KEY,
      room: "public",
    });
    expect(out).toEqual({ ok: false, reason: "UPSTREAM" });
    expectNoneOf(JSON.stringify(out));
    expect(logged.length).toBeGreaterThan(0);
    expectNoneOf(logged.join("\n"));
    expect(await t.run((ctx) => ctx.db.query("photonSeats").collect())).toEqual([]);
  });

  it("caps one device at three asks an hour", async () => {
    const t = setup();
    for (let i = 0; i < 3; i++) {
      await t.action(api.photonSeats.optIn, {
        handle: `+1678555010${i}`,
        keyHash: KEY,
        room: "public",
      });
    }
    expect(
      await t.action(api.photonSeats.optIn, {
        handle: "+16785550109",
        keyHash: KEY,
        room: "public",
      }),
    ).toEqual({ ok: false, reason: "SLOW_DOWN" });
  });

  it("keeps seats for the judge room when the public ones are taken", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < PHOTON_SEATS.public; i++) {
        await ctx.db.insert("photonSeats", {
          assignmentId: `asg_seed_${i}`,
          handleKey: `${i}`.padStart(64, "0"),
          room: "public",
          state: "pending",
          createdAt: NOW,
        });
      }
    });
    expect(
      await t.action(api.photonSeats.optIn, { handle: HANDLE, keyHash: KEY, room: "public" }),
    ).toEqual({ ok: false, reason: "FULL" });
    expect(
      await t.action(api.photonSeats.optIn, {
        handle: HANDLE,
        keyHash: "b".repeat(64),
        room: "judge",
      }),
    ).toMatchObject({ ok: true });
  });

  it("the sweep releases unused seats after a day and deletes held words", async () => {
    const t = setup();
    await seedGeorgia(t);
    await t.action(api.photonSeats.optIn, { handle: HANDLE, keyHash: KEY, room: "public" });
    await t.action(api.photonSeats.optIn, {
      handle: "+14045550177",
      keyHash: "c".repeat(64),
      room: "public",
    });
    await deliver(t, delivery(text(SAID)));

    vi.setSystemTime(NOW + Math.max(PHOTON_PENDING_MS, PHOTON_HOLD_MS) + 60_000);
    await t.action(internal.photonSeats.sweep, {});
    const seats = await t.run((ctx) => ctx.db.query("photonSeats").collect());
    // The texted seat stays (30 days); the never-texted one is released.
    expect(seats.map((s) => s.state).sort()).toEqual(["active", "released"]);
    const rows = await t.run((ctx) => ctx.db.query("photonMessages").collect());
    expect(rows.every((r) => r.words === undefined)).toBe(true);
    const threads = await t.run((ctx) => ctx.db.query("photonThreads").collect());
    expect(threads.every((r) => r.draft === undefined)).toBe(true);
  });
});

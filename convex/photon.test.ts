// Text it instead, end to end: Photon's signed webhook, the thread, YES, STOP, the opt-in
// action and the sweep. Photon's API is a fake behind a stubbed fetch that keeps assignments,
// replays an idempotent create, and can lose a create's answer or fail a release, so every
// request it would get is recorded and checked. TEST DATA: the phone numbers and emails here
// are planted to prove they are never stored, returned or logged.

import { createHmac, randomBytes } from "node:crypto";
import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import photonTest from "@photon-ai/convex/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  LOST_LINE_REFUSALS,
  PHOTON_HOLD_MS,
  PHOTON_PENDING_MS,
  PHOTON_REPLIES_PER_HOUR,
  PHOTON_SEATS,
  PHOTON_VOICE_MAX_MS,
  SAVE_POLL_MS,
  SAVE_WAIT_MS,
  SAVED_LINE_MS,
  SAVING_STALE_MS,
} from "./limits";
import {
  CONSENT_LINE,
  E164_ANYWHERE,
  handleKey,
  intentOf,
  LINES,
  scrubThread,
  takeBackCode,
} from "./photonText";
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
const INTL = "+44 20 7123 4567";
const AGENT = "usr_line";
const PERSON = "usr_person";
const SPACE = "spc_1";
const KEY = "a".repeat(64);
/** Everything that must never appear in a row, a result, a request we make, or a log line. */
const PLANTED = [HANDLE, "6785550123", EMAIL_HANDLE, "7123 4567", "+442071234567"];
/** TEST DATA. Places on one approach only: chastain-e, right onto frey-nw. */
const SAID =
  "I was driving on Chastain, turning right onto Frey, and I almost hit someone in the " +
  "crosswalk because I couldn't see them. Call me at 678-555-0123.";
const MINUTE = 60_000;

interface Sent {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}
let sent: Sent[] = [];
let logged: string[] = [];

/** Photon's side: assignments by id, and the assignment each idempotency key made. */
interface Held {
  id: string;
  handle: string;
  createdAt: number;
  released: boolean;
}
const atPhoton = new Map<string, Held>();
/** Handles that have texted the line, so Photon reports their seat as received. */
const texted = new Set<string>();
const byKey = new Map<string, string>();
/** ok; refuse (422, nothing made); lost (made at Photon, but the answer is a 500). */
let createMode: "ok" | "refuse" | "lost" = "ok";
let releaseFails = false;
/** What Photon answers a send with. */
let messagesStatus = 202;
/** Runs once when a voice note's details are next fetched from Photon. */
let onAttachmentInfo: (() => Promise<unknown>) | null = null;

/** Voice note audio at Photon, by attachment id. */
const voiceFiles = new Map<string, { contentType: string; audio: string }>();
/** AssemblyAI's side: transcripts by id, what a finished one says, and how one ends. */
const transcripts = new Map<string, { deleted: boolean }>();
let spoken = SAID;
let transcriptStatus: "completed" | "error" | "processing" = "completed";
const AAI_KEY = "aai_test_key";

async function assemblyApi(request: Request, path: string): Promise<Response> {
  const headers = Object.fromEntries(request.headers);
  if (request.method === "POST" && path === "/v2/upload") {
    const bytes = new Uint8Array(await request.arrayBuffer());
    sent.push({ method: "POST", path, body: { bytes: bytes.length }, headers });
    return json(200, { upload_url: `https://cdn.assemblyai.test/upload/${bytes.length}` });
  }
  const text = request.method === "POST" ? await request.text() : "";
  sent.push({ method: request.method, path, body: text === "" ? null : JSON.parse(text), headers });
  if (request.method === "POST" && path === "/v2/transcript") {
    const id = `tr_${transcripts.size + 1}`;
    transcripts.set(id, { deleted: false });
    return json(200, { id, status: "queued" });
  }
  const id = path.slice("/v2/transcript/".length);
  const held = transcripts.get(id);
  if (!held || held.deleted) return json(404, { error: "Transcript not found" });
  if (request.method === "DELETE") {
    held.deleted = true;
    return json(200, { id, status: "completed" });
  }
  return json(200, {
    id,
    status: transcriptStatus,
    ...(transcriptStatus === "completed" ? { text: spoken } : {}),
  });
}

/** A received voice note whose audio Photon holds, optionally with the length Photon saw. */
function voiceNote(attachmentId: string, durationMs?: number, contentType = "audio/x-caf") {
  voiceFiles.set(attachmentId, { contentType, audio: `fake-audio-bytes-${attachmentId}` });
  return message({
    type: "voice",
    attachmentId,
    ...(durationMs !== undefined ? { metadata: { voice: { durationMs } } } : {}),
  });
}

/** Every request this test made to AssemblyAI, in order. */
const toAssembly = () => sent.filter((s) => s.path.startsWith("/v2/"));

function assignment(held: Held) {
  return {
    id: held.id,
    assignedPhoneNumber: LINE,
    handle: held.handle,
    // A seat Photon has received a text on reports "received", as the real API does.
    optIn: { state: [...texted].some((h) => h === held.handle) ? "received" : "pending" },
    platform: "imessage",
    projectId: PROJECT,
    createdAt: new Date(held.createdAt).toISOString(),
    updatedAt: new Date(held.createdAt).toISOString(),
    ...(held.released ? { releasedAt: new Date(held.createdAt).toISOString() } : {}),
  };
}

/** An assignment made at Photon directly, as if our answer for it was lost long ago. */
function madeAtPhoton(handle: string, createdAt = Date.now()): string {
  const id = `asg_${atPhoton.size + 1}`;
  atPhoton.set(id, { id, handle, createdAt, released: false });
  return id;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function photonApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.host === "api.assemblyai.com") return assemblyApi(request, url.pathname);
  const path = url.pathname;
  const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
  const headers = Object.fromEntries(request.headers);
  sent.push({ method: request.method, path, body: text === "" ? null : JSON.parse(text), headers });
  const assignments = `/v1/projects/${PROJECT}/platforms/imessage/assignments`;
  if (request.method === "POST" && path === assignments) {
    if (createMode === "refuse")
      return json(422, { code: "INVALID", message: `bad handle ${HANDLE}` });
    const key = headers["idempotency-key"] ?? "";
    let id = byKey.get(key);
    if (id === undefined) {
      id = madeAtPhoton((JSON.parse(text) as { handle: string }).handle);
      byKey.set(key, id);
    }
    if (createMode === "lost") return json(500, { code: "INTERNAL", message: `lost ${HANDLE}` });
    return json(201, assignment(atPhoton.get(id)!));
  }
  if (request.method === "GET" && path === assignments) {
    return json(200, {
      assignments: [...atPhoton.values()].filter((a) => !a.released).map(assignment),
    });
  }
  if (path.startsWith(`${assignments}/`)) {
    const held = atPhoton.get(path.slice(assignments.length + 1));
    if (!held) return json(404, { code: "NOT_FOUND" });
    if (request.method === "DELETE") {
      // 500, not 503: the SDK retries a 503 on a timer, which fake timers never fire.
      if (releaseFails) return json(500, { code: "INTERNAL" });
      held.released = true;
    }
    return json(200, assignment(held));
  }
  if (request.method === "POST" && path === `/v1/projects/${PROJECT}/messages`) {
    return new Response("", { status: messagesStatus });
  }
  const attachments = `/v1/projects/${PROJECT}/attachments/`;
  if (request.method === "GET" && path.startsWith(attachments)) {
    const [attachmentId = "", content] = path.slice(attachments.length).split("/");
    const file = voiceFiles.get(attachmentId);
    if (!file) return json(404, { code: "ATTACHMENT_NOT_FOUND" });
    if (content === "content") {
      return new Response(file.audio, {
        status: 200,
        headers: { "content-type": file.contentType },
      });
    }
    if (onAttachmentInfo) {
      const hook = onAttachmentInfo;
      onAttachmentInfo = null;
      await hook();
    }
    const at = new Date(NOW).toISOString();
    return json(200, {
      id: attachmentId,
      projectId: PROJECT,
      contentType: file.contentType,
      sizeBytes: file.audio.length,
      createdAt: at,
      updatedAt: at,
    });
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
    createdAt: new Date(Date.now()).toISOString(),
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
  vi.stubEnv("ASSEMBLYAI_API_KEY", AAI_KEY);
  vi.stubEnv("SW_DAILY_USD_CAP", "20");
  vi.stubEnv("SW_PAUSE", "");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(Math, "random").mockReturnValue(0);
  sent = [];
  logged = [];
  atPhoton.clear();
  texted.clear();
  byKey.clear();
  createMode = "ok";
  releaseFails = false;
  messagesStatus = 202;
  onAttachmentInfo = null;
  voiceFiles.clear();
  transcripts.clear();
  spoken = SAID;
  transcriptStatus = "completed";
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

const rows = (t: T) => t.run((ctx) => ctx.db.query("photonMessages").collect());
const seats = (t: T) => t.run((ctx) => ctx.db.query("photonSeats").collect());
const threads = (t: T) => t.run((ctx) => ctx.db.query("photonThreads").collect());
const accounts = (t: T) => t.run((ctx) => ctx.db.query("accounts").collect());
const optIn = (t: T, handle = HANDLE, room: "public" | "judge" = "public", keyHash = KEY) =>
  t.action(api.photonSeats.optIn, { handle, keyHash, room });

describe("photon webhook", () => {
  it("refuses a bad signature and stores nothing", async () => {
    const t = setup();
    const forged = delivery(text(SAID), "evt_bad", `whsec_${randomBytes(24).toString("base64")}`);
    expect((await deliver(t, forged)).status).toBe(401);
    expect(await rows(t)).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("does nothing while the switch is off", async () => {
    vi.stubEnv("SW_PHOTON", "");
    const t = setup();
    expect((await deliver(t, delivery(text(SAID)))).status).toBe(200);
    expect(await rows(t)).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("honors STOP while the switch is off", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    expect((await threads(t))[0]!.draft).toBeDefined();
    const before = replies().length;
    vi.stubEnv("SW_PHOTON", "");
    expect((await deliver(t, delivery(text("STOP")))).status).toBe(200);
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect((await seats(t))[0]!.state).toBe("released");
    expect(replies()).toHaveLength(before);
  });

  it("never answers its own line", async () => {
    const t = setup();
    const own = { ...text("hello"), sentBy: { id: AGENT, handle: LINE, kind: "agent" } };
    await deliver(t, delivery(own));
    expect(await rows(t)).toEqual([]);
    expect(replies()).toEqual([]);
  });

  it("skips a message with no receiving line, so no reply is ever unsendable", async () => {
    const t = setup();
    const unroutable: Record<string, unknown> = { ...text(SAID) };
    delete unroutable.receivedBy;
    expect(await (await deliver(t, delivery(unroutable))).text()).toBe("unroutable");
    expect(await rows(t)).toEqual([]);
    expect(await threads(t)).toEqual([]);
  });

  it("ignores read receipts and reactions", async () => {
    const t = setup();
    await deliver(t, delivery(message({ type: "reaction", reaction: "love", messageId: "x" })));
    expect(await rows(t)).toEqual([]);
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
    expect(await t.mutation(internal.photonData.takeReply, { spaceId: "spc_2" })).toBe(true);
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
    expect(out[1]).not.toMatch(/crosswalk|almost hit|see them/i);
    const send = sent.find((s) => s.path.endsWith("/messages"))!;
    expect(send.body).toMatchObject({ spaceId: SPACE, senderId: AGENT });

    // The turn read the words, so the message row holds none; the draft holds them, scrubbed.
    const stored = await rows(t);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.words).toBeUndefined();
    const draft = (await threads(t))[0]!.draft!;
    expect(draft.words).toMatch(/Chastain/);
    expect(draft.words).not.toContain("555-0123");
    expectNoneOf(await everything(t));
    expectNoneOf(await componentMessages(t));
    expectNoneOf(JSON.stringify(sent.map((s) => s.body)));
    expectNoneOf(logged.join("\n"));
  });

  it("removes emails and international numbers before storing, and the account keeps no words", async () => {
    const t = setup();
    await seedGeorgia(t);
    const said = `${SAID} Or mail ${EMAIL_HANDLE}, or call ${INTL}.`;
    await deliver(t, delivery(text(said)));
    expectNoneOf(await everything(t));
    await deliver(t, delivery(text("YES")));
    const saved = await accounts(t);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.wordsKept).toBeUndefined();
    expectNoneOf(await everything(t));
  });

  it("publishes nothing without a YES", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    expect(await accounts(t)).toEqual([]);
  });

  it("a redelivered message is stored once and answered once", async () => {
    const t = setup();
    await seedGeorgia(t);
    const once = delivery(text(SAID), "evt_same");
    await deliver(t, once);
    const after = replies().length;
    expect((await deliver(t, once)).status).toBe(200);
    expect(await rows(t)).toHaveLength(1);
    expect(replies()).toHaveLength(after);
  });

  it("YES saves it on the corner once, as a thread account with no words", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));

    expect(logged).toEqual([]);
    const saved = await accounts(t);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ engine: "thread", fromLeg: "chastain-e", movement: "RIGHT" });
    expect(saved[0]!.wordsKept).toBeUndefined();
    expect(replies().at(-1)).toMatch(new RegExp(`^Saved for Chastain and Frey\\..*/c/${GA}$`));
    expect((await threads(t))[0]!.draft).toBeUndefined();

    await deliver(t, delivery(text("yes")));
    expect(await accounts(t)).toHaveLength(1);
    expect(replies().at(-1)).toBe(LINES.nothingWaiting);
    expect(await t.query(api.photon.proof, {})).toEqual({
      on: true,
      messages: 3,
      voiceHeard: 0,
      threads: 1,
      saved: 1,
      cap: 10_000,
    });
    expectNoneOf(await everything(t));
  });

  it("says which side of the street a reading comes from, so two approaches never get the same reply", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text("a car on Chastain turned right onto Frey")));
    expect(replies().at(-1)).toBe(
      "A car was turning right from the east on Chastain Rd. Reply YES to put it on Chastain and Frey.",
    );
    await deliver(t, delivery(text("a car on Chastain turned right onto Barrett Lakes")));
    expect(replies().at(-1)).toBe(
      "A car was turning right from the southwest on Chastain Rd. Reply YES to put it on Chastain and Frey.",
    );
    expect((await threads(t))[0]!.draft).toMatchObject({
      fromLeg: "chastain-sw",
      movement: "RIGHT",
    });
  });

  it("a YES whose words now read another turn saves nothing, states the new reading, and the next YES saves it", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    expect(thread.draft).toMatchObject({ fromLeg: "chastain-e", movement: "RIGHT" });
    // As if the reply had gone out under a grammar that read a left turn.
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, { draft: { ...thread.draft!, movement: "LEFT" } }),
    );
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toEqual([]);
    expect(replies().at(-1)).toMatch(/turning right .*Reply YES to put it on Chastain and Frey\.$/);
    expect(replies()).toContain(LINES.readAgain);
    expect((await threads(t))[0]!.draft).toMatchObject({ step: "yes", movement: "RIGHT" });

    await deliver(t, delivery(text("YES")));
    const saved = await accounts(t);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ engine: "thread", fromLeg: "chastain-e", movement: "RIGHT" });
  });

  it("a second YES sent before the new reading reached the person saves nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, { draft: { ...thread.draft!, movement: "LEFT" } }),
    );
    // The YES reads a right turn now; Photon cannot send the reply saying so yet.
    messagesStatus = 503;
    await deliver(t, delivery(text("YES")));
    // A second YES, typed before that reply arrived, does not confirm it.
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toEqual([]);
    messagesStatus = 202;
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toEqual([]);
    expect(replies().at(-1)).toMatch(/turning right from the east on Chastain Rd\. Reply YES/);
    // A YES to the reply that reached the person saves it.
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
    expect((await accounts(t))[0]).toMatchObject({ fromLeg: "chastain-e", movement: "RIGHT" });
  });

  it("a YES the person sent before the new reading went out confirms nothing, however late it arrives", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, { draft: { ...thread.draft!, movement: "LEFT" } }),
    );
    // Typed now; its webhook reaches us only after the reply below has gone out (each
    // delivery here runs 40 seconds of the turn and its sends).
    const late = text("YES");
    await deliver(t, delivery(text("YES")));
    expect(replies().at(-1)).toMatch(/turning right from the east on Chastain Rd\. Reply YES/);
    await deliver(t, delivery(late));
    expect(await accounts(t)).toEqual([]);
    // A YES typed after that reply went out saves it.
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
  });

  it("takes a waiting reading only when the consent line and the reading went out before the YES", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    const take = (since: number) =>
      t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev: thread.rev,
        messageIds: [],
        since,
      });
    // A YES sent before both lines went out: the consent line is not yet sent for it.
    expect(await take(Date.now() - 60_000)).toEqual({
      status: "no_consent",
      resend: false,
      cornerSlug: "ga-chastain-frey",
    });
    expect((await threads(t))[0]!.draft).toEqual(thread.draft);
    expect(await take(Date.now() + 60_000)).toMatchObject({ status: "taken" });
  });

  it("a draft held from before replies kept their reading is read again on YES, then saved on the next", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    const legacy = { ...thread.draft! };
    delete legacy.movement;
    delete legacy.fromLeg;
    await t.run((ctx) => ctx.db.replace("photonThreads", thread._id, { ...thread, draft: legacy }));
    expect((await threads(t))[0]!.draft).toEqual(legacy);
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toEqual([]);
    expect(replies()).toContain(LINES.readAgain);
    expect(replies().at(-1)).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
  });

  it("stops counting a saved story on /proof once it is taken down", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    expect((await t.query(api.photon.proof, {})).saved).toBe(1);

    const [saved] = await accounts(t);
    await t.run((ctx) => ctx.db.patch("accounts", saved!._id, { status: "removed" }));
    expect((await t.query(api.photon.proof, {})).saved).toBe(0);
  });

  it("yeah is not consent, only YES is", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("yeah")));
    expect(await accounts(t)).toEqual([]);
  });

  it("a turn that lost the race to a newer message writes nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    expect(
      await t.mutation(internal.photonData.commit, {
        spaceId: SPACE,
        rev: thread.rev - 1,
        messageIds: [],
        draft: null,
      }),
    ).toBe(false);
    expect(
      await t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev: thread.rev - 1,
        messageIds: [],
        since: Date.now(),
      }),
    ).toEqual({ status: "superseded" });
    expect((await threads(t))[0]!.draft).toEqual(thread.draft);
  });

  it("a clarification keeps the first time, so the draft is deleted a day after the first words", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text("A car turned right and almost hit me.")));
    const first = (await threads(t))[0]!.draft!.heldSince;
    vi.setSystemTime(Date.now() + 22 * 60 * MINUTE);
    await deliver(t, delivery(text("1")));
    const draft = (await threads(t))[0]!.draft!;
    expect(draft.step).toBe("leg");
    expect(draft.heldSince).toBe(first);
    vi.setSystemTime(first + PHOTON_HOLD_MS + 11 * MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    expect((await threads(t))[0]!.draft).toBeUndefined();
  });

  it("asks which corner when the words name none, and a number picks it", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text("A car turned right and almost hit me.")));
    expect(replies().at(-1)).toMatch(/^Which corner\? 1 Chastain and Frey/);
    await deliver(t, delivery(text("1")));
    expect(replies().at(-1)).toMatch(/Which way were they coming\? 1 From the /);
    await deliver(t, delivery(text("1")));
    // The reply a YES confirms states the reading with the picked side, not a bare prompt.
    expect(replies().at(-1)).toBe(
      "A car was turning right from the southeast on Barrett Lakes Blvd. Reply YES to put it on Chastain and Frey.",
    );
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
  });

  it("a YES sent before the picked side was stated keeps that side and asks again", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text("A car turned right and almost hit me.")));
    await deliver(t, delivery(text("1")));
    expect(replies().at(-1)).toMatch(/Which way were they coming\? 1 From the /);
    const second = (await threads(t))[0]!.draft!.legOptions![1]!;
    // Typed before the reply that states the picked side went out.
    const early = text("YES");
    await deliver(t, delivery(text("2")));
    const stated = replies().at(-1)!;
    expect(stated).toMatch(
      /^A car was turning right from the .+\. Reply YES to put it on Chastain and Frey\.$/,
    );
    await deliver(t, delivery(early));
    expect(await accounts(t)).toEqual([]);
    expect(replies().slice(-2)).toEqual([LINES.readAgain, stated]);
    expect((await threads(t))[0]!.draft).toMatchObject({ step: "yes", fromLeg: second });
    await deliver(t, delivery(text("YES")));
    expect((await accounts(t)).map((a) => a.fromLeg)).toEqual([second]);
  });

  describe("a YES sent twice while the first one saves", () => {
    /** The first YES's turn, up to its save: it takes the draft and marks the save running. */
    async function firstYesTakes(t: T) {
      await seedGeorgia(t);
      await deliver(t, delivery(text(SAID)));
      const { rev } = (await threads(t))[0]!;
      const taken = await t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev,
        messageIds: [],
        since: Date.now() + MINUTE,
      });
      if (taken.status !== "taken") throw new Error(`not taken: ${taken.status}`);
      return { rev, draft: taken.draft };
    }
    /** The second YES arrives, and its turn runs a few seconds (Photon cancels the first). */
    async function secondYesArrives(t: T) {
      await t.fetch("/photon/webhook", delivery(text("YES")));
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(1000);
        await t.finishInProgressScheduledFunctions();
      }
    }

    it("when the first save is refused, the second YES saves the story", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      const before = replies().length;
      await secondYesArrives(t);
      // The first save is refused (account writes paused): its turn puts the draft back.
      await t.mutation(internal.photonData.restoreDraft, { spaceId: SPACE, ...first });
      await settle(t);
      expect(await accounts(t)).toHaveLength(1);
      // One reply for the second YES: its own Saved line, nothing before or after it.
      const answer = replies().slice(before);
      expect(answer).toHaveLength(1);
      expect(answer[0]).toMatch(/^Saved for Chastain and Frey\./);
      expect((await threads(t))[0]!.saving).toBeUndefined();
    });

    it("when the first save lands, the second YES gets its Saved line, not 'nothing is waiting'", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      const before = replies().length;
      await secondYesArrives(t);
      const line = "Saved for Chastain and Frey. Reply TAKE BACK 1234 to remove it.";
      await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: line,
        since: 0,
        rev: first.rev,
      });
      await settle(t);
      // One reply for the second YES: the first save's line, once, and no "Still saving".
      expect(replies().slice(before)).toEqual([line]);
      await settle(t);
      expect(replies().slice(before)).toEqual([line]);
      expect((await threads(t))[0]!.saving).toBeUndefined();
    });

    /** Every word any message row still holds. */
    const heldWords = async (t: T) =>
      (await t.run((ctx) => ctx.db.query("photonMessages").collect()))
        .map((r) => r.words)
        .filter((w) => w !== undefined);

    it("a Saved line that lands before the second YES is read answers it alone", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      const before = replies().length;
      await t.fetch("/photon/webhook", delivery(text("YES")));
      const line = "Saved for Chastain and Frey. Reply TAKE BACK 1234 to remove it.";
      await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: line,
        since: 0,
        rev: first.rev,
      });
      await settle(t);
      expect(replies().slice(before)).toEqual([line]);
      expect(await heldWords(t)).toEqual([]);
    });

    it("another story's Saved line does not hide that this save is still running", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      const before = replies().length;
      // An older story's line, owed when the second YES's wait ends; this save's mark stays.
      const line = "Saved for Chastain and Frey. Reply TAKE BACK 1234 to remove it.";
      await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: line,
        since: 0,
        rev: first.rev - 1,
      });
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([line, LINES.stillSaving]);
    });

    it("a correction that clears the reading is not undone by the first save's refusal", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await deliver(t, delivery(text("A car went straight from Chastain onto Frey.")));
      expect(replies().at(-1)).toBe(LINES.noExit);
      expect((await threads(t))[0]!.draft).toBeUndefined();
      await t.mutation(internal.photonData.restoreDraft, { spaceId: SPACE, ...first });
      expect((await threads(t))[0]!.draft).toBeUndefined();
      await deliver(t, delivery(text("YES")));
      expect(replies().at(-1)).toBe(LINES.nothingWaiting);
      expect(await accounts(t)).toEqual([]);
    });

    /** Spends the hour's reply budget. */
    async function spendReplies(t: T) {
      for (let i = 0; i < PHOTON_REPLIES_PER_HOUR; i++)
        await t.mutation(internal.photonData.takeReply, { spaceId: SPACE });
    }

    it.each([
      ["before the second YES is read", false],
      ["while the second YES waits", true],
    ])(
      "a story whose hold ended as it saved is answered, budget spent, refused %s",
      async (_, waits) => {
        const t = setup();
        const first = await firstYesTakes(t);
        await spendReplies(t);
        const before = replies().length;
        if (waits) await secondYesArrives(t);
        // The first save is refused after the draft's hold ended: its words cannot go back.
        const old = { ...first.draft, heldSince: Date.now() - PHOTON_HOLD_MS - 1 };
        const back = await t.mutation(internal.photonData.restoreDraft, {
          spaceId: SPACE,
          rev: first.rev,
          draft: old,
        });
        if (waits) await settle(t);
        else await deliver(t, delivery(text("YES")));
        expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
        expect(back).toBe("lost");
        const thread = (await threads(t))[0]!;
        expect(thread.draft).toBeUndefined();
        expect(thread.saving).toBeUndefined();
        expect(await accounts(t)).toEqual([]);
        expect(await heldWords(t)).toEqual([]);
      },
    );

    /** The first save is refused once the draft's hold has ended: the story is lost. */
    async function lostWhileSaving(t: T, first: Awaited<ReturnType<typeof firstYesTakes>>) {
      const old = { ...first.draft, heldSince: Date.now() - PHOTON_HOLD_MS - 1 };
      await t.mutation(internal.photonData.restoreDraft, {
        spaceId: SPACE,
        rev: first.rev,
        draft: old,
      });
    }

    it("a lost story is still told to a third YES when the second one's turn was cancelled", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await spendReplies(t);
      await lostWhileSaving(t, first);
      // The second YES's turn finds the loss, then a third YES cancels it before it sends.
      const taken = await t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev: (await threads(t))[0]!.rev,
        messageIds: [],
        since: Date.now() + MINUTE,
      });
      expect(taken.status).toBe("lost");
      const before = replies().length;
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
      // Said once: the queued line's key is recorded, so no other turn sends it again.
      expect((await threads(t))[0]!.lost?.key).toBeDefined();
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
    });

    it("a draft put back just before its hold ends is told lost to the YES that comes after", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await spendReplies(t);
      const nearly = { ...first.draft, heldSince: Date.now() - PHOTON_HOLD_MS + 1000 };
      const back = await t.mutation(internal.photonData.restoreDraft, {
        spaceId: SPACE,
        rev: first.rev,
        draft: nearly,
      });
      expect(back).toBe("restored");
      vi.advanceTimersByTime(2000);
      const before = replies().length;
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
      expect((await threads(t))[0]!.draft).toBeUndefined();
    });

    it("a YES sent minutes after 'Still saving' is told the story was lost", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await spendReplies(t);
      const before = replies().length;
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.stillSaving]);
      await lostWhileSaving(t, first);
      vi.advanceTimersByTime(3 * MINUTE);
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.stillSaving, LINES.pastItsDay]);
    });

    it("this save's own Saved line answers the YES when the wait ends, without 'Still saving'", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      const before = replies().length;
      // The save lands as the last check runs: its line is owed while the mark still reads.
      const line = "Saved for Chastain and Frey. Reply TAKE BACK 1234 to remove it.";
      await t.mutation(internal.photonData.noteSaved, { spaceId: SPACE, text: line, since: 0 });
      const thread = (await threads(t))[0]!;
      await t.run((ctx) =>
        ctx.db.patch("photonThreads", thread._id, {
          savedLines: thread.savedLines!.map((l) => ({ ...l, rev: first.rev })),
        }),
      );
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([line]);
    });

    it("a refused save that keeps the story is charged to the hour's replies", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await spendReplies(t);
      const before = replies().length;
      await secondYesArrives(t);
      // Its own save fails too (the thread key is missing), after the first one is refused.
      vi.stubEnv("SW_PHOTON_HMAC_KEY", "");
      await t.mutation(internal.photonData.restoreDraft, { spaceId: SPACE, ...first });
      await settle(t);
      // No reply past the budget, and the story waits for another YES.
      expect(replies().slice(before)).toEqual([]);
      expect((await threads(t))[0]!.draft).toMatchObject({ step: "yes" });
      // A first save still running when the wait ends is still answered.
      vi.stubEnv("SW_PHOTON_HMAC_KEY", "test-hmac-secret");
      await t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev: (await threads(t))[0]!.rev,
        messageIds: [],
        since: Date.now() + MINUTE,
      });
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.stillSaving]);
      expect(await heldWords(t)).toEqual([]);
    });

    it("a reply the spent budget cannot pay for does not hold back the one that ends the wait", async () => {
      const t = setup();
      await firstYesTakes(t);
      await spendReplies(t);
      const before = replies().length;
      // A voice note that cannot be heard (paused) and a YES, read in one turn.
      vi.stubEnv("SW_PAUSE", "1");
      await t.fetch("/photon/webhook", delivery(voiceNote("att_m2", 9_000)));
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.stillSaving]);
    });

    it("a taken-back story's unsent Saved line does not silence 'nothing is waiting'", async () => {
      const t = setup();
      await seedGeorgia(t);
      await deliver(t, delivery(text(SAID)));
      await deliver(t, delivery(text("YES")));
      const [saved] = await accounts(t);
      // A line for that story still owed, then the story is taken back on the corner.
      await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: "Saved for Chastain and Frey. Reply TAKE BACK 1234 to remove it.",
        since: 0,
        accountId: saved!._id,
      });
      await t.run((ctx) => ctx.db.patch("accounts", saved!._id, { status: "removed" }));
      const before = replies().length;
      await deliver(t, delivery(text("YES")));
      expect(replies().slice(before)).toEqual([LINES.nothingWaiting]);
    });

    it("waits at most 20 seconds, once a second, even if the first save never ends", async () => {
      const t = setup();
      await firstYesTakes(t);
      const before = replies().length;
      await t.fetch("/photon/webhook", delivery(text("YES")));
      let answeredAt = -1;
      for (let second = 1; second <= 40 && answeredAt < 0; second++) {
        vi.advanceTimersByTime(1000);
        await t.finishInProgressScheduledFunctions();
        if (replies().length > before) answeredAt = second;
      }
      expect(replies().slice(before)).toEqual([LINES.stillSaving]);
      expect(answeredAt).toBeGreaterThanOrEqual(SAVE_WAIT_MS / 1000);
      expect(answeredAt).toBeLessThanOrEqual(SAVE_WAIT_MS / 1000 + 5);
      // The turn ran again once a second, 20 times, and nothing is left waiting.
      await settle(t);
      expect(replies().slice(before)).toEqual([LINES.stillSaving]);
      const reruns = (
        await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())
      ).filter((f) => f.name.includes("photonTurn"));
      expect(reruns).toHaveLength(SAVE_WAIT_MS / SAVE_POLL_MS);
      expect(reruns.filter((f) => f.state.kind !== "success")).toEqual([]);
      // The YES's own words are dropped once it is answered.
      expect(await heldWords(t)).toEqual([]);
    });

    it("a first turn that died is waited on once, then no longer", async () => {
      const t = setup();
      await firstYesTakes(t);
      await deliver(t, delivery(text("YES")));
      expect(replies().at(-1)).toBe(LINES.stillSaving);
      vi.setSystemTime(Date.now() + SAVING_STALE_MS);
      await deliver(t, delivery(text("YES")));
      expect(replies().at(-1)).toBe(LINES.nothingWaiting);
      expect(await accounts(t)).toEqual([]);
    });

    it("a correction sent while the first save runs is kept when that save is refused", async () => {
      const t = setup();
      const first = await firstYesTakes(t);
      await deliver(t, delivery(text("A car turned left from Frey onto Chastain.")));
      const corrected = (await threads(t))[0]!.draft!;
      expect(corrected.words).toMatch(/turned left/);
      await t.mutation(internal.photonData.restoreDraft, { spaceId: SPACE, ...first });
      const after = (await threads(t))[0]!;
      expect(after.draft).toEqual(corrected);
      expect(after.saving).toBeUndefined();
    });
  });

  it("a YES after a draft's hold ran out is told so once, and a new story saves", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    vi.advanceTimersByTime(PHOTON_HOLD_MS + MINUTE);
    await deliver(t, delivery(text("YES")));
    expect(replies().at(-1)).toBe(LINES.pastItsDay);
    await deliver(t, delivery(text("YES")));
    expect(replies().at(-1)).toBe(LINES.nothingWaiting);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
  });

  it("a draft the sweep deleted is told lost to the next YES, even with the replies spent", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    vi.advanceTimersByTime(PHOTON_HOLD_MS + MINUTE);
    await t.mutation(internal.photonSeats.expireHeld, { now: Date.now() });
    expect((await threads(t))[0]!.draft).toBeUndefined();
    for (let i = 0; i < PHOTON_REPLIES_PER_HOUR; i++)
      await t.mutation(internal.photonData.takeReply, { spaceId: SPACE });
    const before = replies().length;
    await deliver(t, delivery(text("YES")));
    expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
  });

  /** A held story the sweep deleted unsaved, with the hour's replies spent. */
  async function sweptWithRepliesSpent(t: T) {
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    vi.advanceTimersByTime(PHOTON_HOLD_MS + MINUTE);
    await t.mutation(internal.photonSeats.expireHeld, { now: Date.now() });
    for (let i = 0; i < PHOTON_REPLIES_PER_HOUR; i++)
      await t.mutation(internal.photonData.takeReply, { spaceId: SPACE });
  }

  it("a lost story's line whose send a newer message cancelled goes out again, once", async () => {
    const t = setup();
    await sweptWithRepliesSpent(t);
    const before = replies().length;
    // The line waits to retry, so the next message cancels it.
    messagesStatus = 503;
    await deliver(t, delivery(text("YES")));
    const first = (await threads(t))[0]!.lost?.key;
    // Every request so far was that line, refused (replies() logs attempts too).
    const tried = replies().length;
    expect(tried).toBeGreaterThan(before);
    expect(new Set(replies().slice(before))).toEqual(new Set([LINES.pastItsDay]));
    messagesStatus = 202;
    await deliver(t, delivery(text("YES")));
    expect(replies().slice(tried)).toEqual([LINES.pastItsDay]);
    expect(first).toBeDefined();
    expect((await threads(t))[0]!.lost?.key).not.toBe(first);
    // Once Photon has sent it, a further YES gets nothing past the spent budget.
    await deliver(t, delivery(text("YES")));
    expect(replies().slice(tried)).toEqual([LINES.pastItsDay]);
    expect((await threads(t))[0]!.lost).toBeUndefined();
  });

  it("a lost story's line Photon refuses every time is sent at most LOST_LINE_REFUSALS times", async () => {
    const t = setup();
    await sweptWithRepliesSpent(t);
    const before = replies().length;
    // A 400 is final: one request per send, no retry.
    messagesStatus = 400;
    for (let i = 0; i < LOST_LINE_REFUSALS + 3; i++) await deliver(t, delivery(text("YES")));
    expect(replies().slice(before)).toEqual(Array(LOST_LINE_REFUSALS).fill(LINES.pastItsDay));
    expect((await threads(t))[0]!.lost).toBeUndefined();
  });

  it("a lost story's line cancelled more often than Photon may refuse it still goes out", async () => {
    const t = setup();
    await sweptWithRepliesSpent(t);
    // Each send waits to retry, so the next YES cancels it: none of these is a refusal.
    messagesStatus = 503;
    const keys = new Set<string | undefined>();
    for (let i = 0; i < LOST_LINE_REFUSALS + 1; i++) {
      await deliver(t, delivery(text("YES")));
      keys.add((await threads(t))[0]!.lost?.key);
    }
    // Queued anew by every YES, more often than the cap allows refusals, and never counted as one.
    expect(keys.size).toBe(LOST_LINE_REFUSALS + 1);
    expect(keys.has(undefined)).toBe(false);
    expect((await threads(t))[0]!.lost?.refused).toBeUndefined();
    messagesStatus = 202;
    const tried = replies().length;
    await deliver(t, delivery(text("YES")));
    expect(replies().slice(tried)).toEqual([LINES.pastItsDay]);
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.lost).toBeUndefined();
  });

  it("a correction that holds nothing keeps a lost story's notice for the next YES", async () => {
    const t = setup();
    await sweptWithRepliesSpent(t);
    const before = replies().length;
    // Reads no way out, so no draft; its own reply is past the spent budget.
    await deliver(t, delivery(text("A car went straight from Chastain onto Frey.")));
    await deliver(t, delivery(text("YES")));
    expect(replies().slice(before)).toEqual([LINES.pastItsDay]);
  });

  it("a lost story's line another turn is sending is not sent again", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, {
        draft: undefined,
        lost: { at: Date.now(), key: "in-flight" },
      }),
    );
    const before = replies().length;
    expect(
      await t.mutation(internal.photonData.sendLost, { spaceId: SPACE, turnId: "turn_any" }),
    ).toBe("skip");
    await settle(t);
    expect(replies().slice(before)).toEqual([]);
  });

  it("a YES whose reading was not yet stated gets the draft as takeDraft found it", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, {
        draft: { ...thread.draft!, statedKey: undefined },
      }),
    );
    const taken = await t.mutation(internal.photonData.takeDraft, {
      spaceId: SPACE,
      rev: thread.rev,
      messageIds: [],
      since: Date.now() + MINUTE,
    });
    expect(taken).toMatchObject({
      status: "unstated",
      draft: { step: "yes", fromLeg: "chastain-e" },
    });
  });

  it("records which clock each message's send time came from, and no words", async () => {
    const t = setup();
    await seedGeorgia(t);
    const stamped = text("Hello");
    const unstamped: Record<string, unknown> = { ...text("Hi") };
    delete unstamped.createdAt;
    const ahead = { ...text("Hey"), createdAt: new Date(Date.now() + 10 * MINUTE).toISOString() };
    for (const m of [stamped, unstamped, ahead]) await deliver(t, delivery(m));
    const rows = await t.run((ctx) => ctx.db.query("photonMessages").collect());
    expect(rows.map((r) => r.clock)).toEqual(["photon", "arrival", "ahead"]);
  });

  it("STOP deletes held words and releases the seat", async () => {
    const t = setup();
    await seedGeorgia(t);
    expect(await optIn(t, "678 555 0123")).toMatchObject({ ok: true, line: LINE });
    await deliver(t, delivery(text(SAID)));
    const seat = (await seats(t))[0]!;
    expect(seat).toMatchObject({ state: "active", spaceId: SPACE });

    await deliver(t, delivery(text("STOP")));
    expect(replies().at(-1)).toBe(LINES.stopped);
    expect((await rows(t)).every((r) => r.words === undefined)).toBe(true);
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get("photonSeats", seat._id)))!.state).toBe("released");
    expect(atPhoton.get(seat.assignmentId)!.released).toBe(true);
    expect(await accounts(t)).toEqual([]);

    // Later texts are not read until the person asks for a line again.
    const before = replies().length;
    await deliver(t, delivery(text(SAID)));
    expect(replies()).toHaveLength(before);
    expect((await rows(t)).every((r) => r.words === undefined)).toBe(true);
  });

  it("after STOP, a new seat alone reads nothing; only START restarts the thread", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("STOP")));
    // Anyone can type the number on the site, from either room: that makes a new seat, not a
    // restart, and it cannot choose the thread's room.
    await optIn(t, HANDLE, "judge", "b".repeat(64));
    const before = replies().length;
    await deliver(t, delivery(text(SAID)));
    expect(replies().slice(before)).toEqual([LINES.restart]);
    expect((await rows(t)).every((r) => r.words === undefined)).toBe(true);
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect((await seats(t)).at(-1)!.state).toBe("pending");

    await deliver(t, delivery(text("START")));
    expect(replies().slice(before + 1)).toEqual([CONSENT_LINE, LINES.typeIt]);
    expect((await threads(t))[0]).toMatchObject({ room: "public" });
    expect((await threads(t))[0]!.stopped).toBeUndefined();
    expect((await seats(t)).at(-1)!.state).toBe("active");
    await deliver(t, delivery(text(SAID)));
    expect((await threads(t))[0]!.draft).toBeDefined();
  });

  it("a YES turn that a newer message overtook saves nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const receive = (id: string, words: string) =>
      t.mutation(internal.photonData.receive, {
        messageId: id,
        spaceId: SPACE,
        platform: "imessage",
        kind: "text",
        words,
        senderKey: "c".repeat(64),
        agentSenderId: AGENT,
        stored: {},
      });
    // YES arrives, then a correction, before the YES turn reads anything.
    await receive("msg_yes", "YES");
    await receive("msg_fix", "no, it was a left turn from Chastain onto Frey");
    const state = await t.query(internal.photonData.turnState, {
      spaceId: SPACE,
      messageIds: ["msg_yes"],
    });
    expect(
      await t.mutation(internal.photonData.takeDraft, {
        spaceId: SPACE,
        rev: state.rev,
        messageIds: ["msg_yes"],
        since: state.receivedAt,
      }),
    ).toEqual({ status: "superseded" });
    await settle(t);
    expect(await accounts(t)).toEqual([]);
    expect(replies().at(-1)).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
  });

  /** How many times the thread was sent the line saying its story saved at Chastain and Frey. */
  const savedSends = () =>
    replies().filter((r) => new RegExp(`^Saved for Chastain and Frey\\..*/c/${GA}$`).test(r))
      .length;

  it("YES sends the saved line once, and later turns do not send it again", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    expect(savedSends()).toBe(1);
    await deliver(t, delivery(text("thanks")));
    await deliver(t, delivery(text("ok")));
    expect(savedSends()).toBe(1);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
  });

  it("a YES turn overtaken after its story saved leaves its line to the next turn, sent once", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    // A newer message arrives while the save runs: the turn finds itself cancelled after it.
    // Imported here, not at the top: the client reads its keys from the env when it loads.
    const { photon } = await import("./photon");
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValue(true);
    await deliver(t, delivery(text("YES")));
    cancelled.mockRestore();

    expect(await accounts(t)).toHaveLength(1);
    expect(replies().slice(before)).toEqual([]);
    expect((await threads(t))[0]!.savedLines).toHaveLength(1);

    // The newer message's turn sends it, before its own reply.
    await deliver(t, delivery(text("thanks")));
    const after = replies().slice(before);
    expect(after[0]).toMatch(new RegExp(`^Saved for Chastain and Frey\\..*/c/${GA}$`));
    expect(after.length).toBeGreaterThan(1);
    await deliver(t, delivery(text("ok")));
    expect(savedSends()).toBe(1);
  });

  it("STOP that overtakes a YES turn after its save: the saved line never goes out", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    const { photon } = await import("./photon");
    // STOP overtakes the YES turn after the save. The thread is not stopped yet when the YES
    // turn checks, since only STOP's own turn stops it; that turn runs next, for real.
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValueOnce(true);
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.stopped).toBeUndefined();
    await deliver(t, delivery(text("STOP")));
    cancelled.mockRestore();

    expect(await accounts(t)).toHaveLength(1);
    // STOP does not take the story back, and its reply says so.
    expect(replies().slice(before)).toEqual([LINES.stoppedSaved]);
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
    await deliver(t, delivery(text("hello")));
    expect(savedSends()).toBe(0);
    // A save that lands after STOP records no line at all.
    expect(
      await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: "Saved for X.",
        since: Date.now(),
      }),
    ).toBeNull();
  });

  it("a save whose messages came before a STOP records no line, even after START", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    const since = Date.now();
    vi.setSystemTime(since + 1000);
    await deliver(t, delivery(text("STOP")));
    // A real restart: a new seat, then START, as the person would do it.
    await optIn(t, HANDLE, "judge", "b".repeat(64));
    await deliver(t, delivery(text("START")));
    expect((await threads(t))[0]!.stopped).toBeUndefined();
    const restarted = Date.now();
    const line = { spaceId: SPACE, text: "Saved for X." };
    expect(await t.mutation(internal.photonData.noteSaved, { ...line, since })).toBeNull();
    expect(
      await t.mutation(internal.photonData.noteSaved, { ...line, since: restarted }),
    ).toBeTypeOf("number");
  });

  it("sends a saved line another turn is already sending no second time, and keeps every line", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const since = Date.now();
    const ats: number[] = [];
    // More saved lines than any fixed cap of 3: a thread may save 5 stories in 10 minutes.
    for (let i = 0; i < 6; i++) {
      const at = await t.mutation(internal.photonData.noteSaved, {
        spaceId: SPACE,
        text: `Saved ${i}.`,
        since,
      });
      ats.push(at!);
    }
    expect((await threads(t))[0]!.savedLines).toHaveLength(6);
    await t.run(async (ctx) => {
      const thread = (await ctx.db.query("photonThreads").collect())[0]!;
      await ctx.db.patch("photonThreads", thread._id, {
        savedLines: thread.savedLines!.map((l, i) => (i === 0 ? { ...l, key: "in-flight" } : l)),
      });
    });
    const before = replies().length;
    expect(
      await t.mutation(internal.photonData.sendSaved, {
        spaceId: SPACE,
        turnId: "turn_any",
        at: ats[0]!,
      }),
    ).toBe("skip");
    await settle(t);
    expect(replies().slice(before)).toEqual([]);
  });

  it("a saved line whose send a newer message cancelled, or Photon refused, goes out again", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    // The line waits to retry, so the next message cancels it.
    messagesStatus = 503;
    await deliver(t, delivery(text("YES")));
    const first = (await threads(t))[0]!.savedLines![0]!.key;
    expect(first).toBeDefined();
    // While its send is still pending at Photon, no turn is owed it, so none sends it again.
    expect(await t.mutation(internal.photonData.savedOwed, { spaceId: SPACE })).toEqual([]);
    expect((await threads(t))[0]!.savedLines![0]!.key).toBe(first);
    // Photon refuses the resent line.
    messagesStatus = 400;
    await deliver(t, delivery(text("thanks")));
    const second = (await threads(t))[0]!.savedLines![0]!.key;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);

    messagesStatus = 202;
    const before = replies().length;
    await deliver(t, delivery(text("ok")));
    expect(replies().slice(before)[0]).toMatch(/^Saved for Chastain and Frey\./);
    const sentOnce = replies().length;
    await deliver(t, delivery(text("fine")));
    expect(
      replies()
        .slice(sentOnce)
        .some((r) => r.startsWith("Saved for")),
    ).toBe(false);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
  });

  it("a thread that spent its hour's replies still gets the saved line with its take-back number", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    for (let i = 0; i < PHOTON_REPLIES_PER_HOUR; i++) {
      if (!(await t.mutation(internal.photonData.takeReply, { spaceId: SPACE }))) break;
    }
    expect(await t.mutation(internal.photonData.takeReply, { spaceId: SPACE })).toBe(false);
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.saved).toBe(1);
    expect(savedSends()).toBe(1);
  });

  it("a saved line no turn sent within 15 minutes is dropped", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const { photon } = await import("./photon");
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValue(true);
    await deliver(t, delivery(text("YES")));
    cancelled.mockRestore();
    vi.setSystemTime(Date.now() + SAVED_LINE_MS + MINUTE);
    await deliver(t, delivery(text("thanks")));
    expect(savedSends()).toBe(0);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
  });

  it("a turn overtaken before anything saved sends nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    // Imported here, not at the top: the client reads its keys from the env when it loads.
    const { photon } = await import("./photon");
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValue(true);
    await deliver(t, delivery(text("which corner was that")));
    cancelled.mockRestore();
    expect(replies().slice(before)).toEqual([]);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
  });

  /** The number the thread's Saved line gave for the story saved from it at `index`, oldest first. */
  async function numberOf(t: T, index = 0) {
    const saved = (await accounts(t)).sort((a, b) => a._creationTime - b._creationTime);
    const code = takeBackCode(saved[index]!._id);
    expect(replies().some((r) => r.includes(`Reply TAKE BACK ${code} to remove it.`))).toBe(true);
    return code;
  }

  it("STOP after taking back the newer of two stories still says one stays", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(2);
    await deliver(t, delivery(text(`TAKE BACK ${await numberOf(t, 1)}`)));
    const before = replies().length;
    await deliver(t, delivery(text("STOP")));
    expect(replies().slice(before)).toEqual([LINES.stoppedSaved]);
  });

  it("TAKE BACK with the number from the Saved line takes that story back", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    expect((await t.query(api.photon.proof, {})).saved).toBe(1);
    const code = await numberOf(t);
    await deliver(t, delivery(text(`TAKE BACK ${code}`)));
    expect(replies().at(-1)).toBe(`Taken back ${code}. It no longer counts.`);
    expect((await accounts(t))[0]!.status).toBe("removed");
    expect((await t.query(api.photon.proof, {})).saved).toBe(0);
    // STOP after it says nothing about a story still up.
    await deliver(t, delivery(text("STOP")));
    expect(replies().at(-1)).toBe(LINES.stopped);
  });

  it("TAKE BACK with no number takes nothing and says how", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    for (const said of ["TAKE BACK", "undo"]) {
      await deliver(t, delivery(text(said)));
      expect(replies().at(-1)).toBe(LINES.takeBackHow);
    }
    expect((await accounts(t))[0]!.status).not.toBe("removed");
  });

  it("TAKE BACK takes exactly the story its number names, whenever it arrives", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const first = await numberOf(t, 0);
    // Sent now, naming the first story, and delivered only after a second one saves.
    const late = text(`undo #${first}`);
    await deliver(t, delivery(text("a car on Frey turned left onto Chastain")));
    await deliver(t, delivery(text("YES")));
    const second = await numberOf(t, 1);
    expect(second).not.toBe(first);

    const once = delivery(late, "evt_late_undo");
    await deliver(t, once);
    await deliver(t, once);
    expect(replies().filter((r) => r.startsWith("Taken back"))).toHaveLength(1);
    let saved = (await accounts(t)).sort((a, b) => a._creationTime - b._creationTime);
    expect(saved.map((a) => a.status === "removed")).toEqual([true, false]);

    await deliver(t, delivery(text(`take back ${first}`)));
    expect(replies().at(-1)).toBe(`${first} is already off the corner.`);
    await deliver(t, delivery(text(`TAKE BACK ${second}.`)));
    expect(replies().at(-1)).toBe(`Taken back ${second}. It no longer counts.`);
    saved = (await accounts(t)).sort((a, b) => a._creationTime - b._creationTime);
    expect(saved.map((a) => a.status === "removed")).toEqual([true, true]);
  });

  it("a number no story of this thread has takes nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const real = await numberOf(t);
    const wrong = real === "1234" ? "4321" : "1234";
    await deliver(t, delivery(text(`TAKE BACK ${wrong}`)));
    expect(replies().at(-1)).toBe(`None of your saved stories here has the number ${wrong}.`);
    expect((await accounts(t))[0]!.status).not.toBe("removed");
  });

  it("TAKE BACK naming two numbers gives one reply with both, even with one reply left", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const code = await numberOf(t);
    const wrong = code === "1234" ? "4321" : "1234";
    // In a fresh hour, spend its replies but one.
    vi.setSystemTime(Date.now() + 61 * MINUTE);
    for (let i = 0; i < PHOTON_REPLIES_PER_HOUR - 1; i++) {
      expect(await t.mutation(internal.photonData.takeReply, { spaceId: SPACE })).toBe(true);
    }
    const before = replies().length;
    // Both arrive before their turn runs, so one turn answers both.
    await t.fetch("/photon/webhook", delivery(text(`UNDO ${wrong}`), "evt_undo_wrong"));
    await t.fetch("/photon/webhook", delivery(text(`UNDO ${code}`), "evt_undo_real"));
    await settle(t);
    expect((await accounts(t))[0]!.status).toBe("removed");
    expect(replies().slice(before)).toEqual([
      `None of your saved stories here has the number ${wrong}. Taken back ${code}. It no longer counts.`,
    ]);
  });

  it("a text cut to fit is never a TAKE BACK", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const code = await numberOf(t);
    // Padding pushes the fifth digit past the cut.
    const padded = `TAKE BACK${" ".repeat(600 - 9 - 4)}${code}9`;
    await deliver(t, delivery(text(padded)));
    expect((await accounts(t))[0]!.status).not.toBe("removed");
    expect(replies().at(-1)).not.toMatch(/^Taken back/);
  });

  it("a caption joined with a heard voice note is never a TAKE BACK; a note alone can be", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const heardWith = async (caption: string | undefined, heard: string) => {
      const messageId = `msg_voice_${caption ?? "none"}`;
      await t.run((ctx) =>
        ctx.db.insert("photonMessages", {
          messageId,
          spaceId: SPACE,
          kind: "voice",
          ...(caption ? { words: caption, wordsExpireAt: Date.now() + MINUTE } : {}),
          voiceAttachmentId: "att_join",
          voiceState: "working",
          receivedAt: Date.now(),
        }),
      );
      await t.mutation(internal.photonData.finishVoice, {
        messageId,
        outcome: "heard",
        words: heard,
      });
      const row = await t.run((ctx) =>
        ctx.db
          .query("photonMessages")
          .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
          .unique(),
      );
      return intentOf(row!.words ?? "").kind;
    };
    // "take https://example.com" scrubs to "take"; the note says "Back? 2972."
    expect(await heardWith(scrubThread("take https://example.com"), "Back? 2972.")).toBe("words");
    expect(await heardWith(undefined, "Take back 2972.")).toBe("takeBack");
  });

  it("another thread's TAKE BACK with a real number touches nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const code = await numberOf(t);
    // A second thread, keyed by its own space the way the turn keys every thread.
    await t.run((ctx) =>
      ctx.db.insert("photonThreads", {
        spaceId: "spc_other",
        room: "public",
        consentSent: true,
        rev: 1,
        saved: 0,
      }),
    );
    const result = await t.mutation(internal.photonData.takeBack, {
      spaceId: "spc_other",
      rev: 1,
      messageIds: [],
      keyHash: await handleKey("space:spc_other", "test-hmac-secret"),
      codes: [code],
    });
    expect(result).toEqual(["none"]);
    expect((await accounts(t))[0]!.status).not.toBe("removed");
  });

  it("a TAKE BACK turn a newer message overtook removes nothing", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("YES")));
    const thread = (await threads(t))[0]!;
    const keyHash = (await t.run((ctx) => ctx.db.query("rooms").first()))!.keyHash;
    const result = await t.mutation(internal.photonData.takeBack, {
      spaceId: SPACE,
      rev: thread.rev - 1,
      messageIds: [],
      keyHash,
      codes: [await numberOf(t)],
    });
    expect(result).toBe("superseded");
    expect((await accounts(t))[0]!.status).not.toBe("removed");
  });

  it("a story taken back before its saved line went out never gets that line", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    // Imported here, not at the top: the client reads its keys from the env when it loads.
    const { photon } = await import("./photon");
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValue(true);
    await deliver(t, delivery(text("YES")));
    cancelled.mockRestore();
    expect((await threads(t))[0]!.savedLines).toHaveLength(1);
    // A line from before lines named their story is dropped too, unsent.
    const thread = (await threads(t))[0]!;
    await t.run((ctx) =>
      ctx.db.patch("photonThreads", thread._id, {
        savedLines: [...thread.savedLines!, { text: "Saved for an older story", at: Date.now() }],
      }),
    );

    const code = takeBackCode((await accounts(t))[0]!._id);
    await deliver(t, delivery(text(`TAKE BACK ${code}`)));
    expect(replies().slice(before)).toEqual([`Taken back ${code}. It no longer counts.`]);
    expect(savedSends()).toBe(0);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
    expect((await accounts(t))[0]!.status).toBe("removed");
  });

  it("a saved line whose story was taken off the corner is never sent or recorded", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    // Imported here, not at the top: the client reads its keys from the env when it loads.
    const { photon } = await import("./photon");
    const cancelled = vi.spyOn(photon, "isCancelled").mockResolvedValue(true);
    await deliver(t, delivery(text("YES")));
    cancelled.mockRestore();
    const account = (await accounts(t))[0]!;
    // Taken down before its line went out (by the clerk, say).
    await t.run((ctx) => ctx.db.patch("accounts", account._id, { status: "removed" }));
    await deliver(t, delivery(text("thanks")));
    expect(
      replies()
        .slice(before)
        .some((r) => r.startsWith("Saved")),
    ).toBe(false);
    expect(savedSends()).toBe(0);
    expect((await threads(t))[0]!.savedLines).toBeUndefined();
    // And a line for it is not recorded afterwards.
    const at = await t.mutation(internal.photonData.noteSaved, {
      spaceId: SPACE,
      text: "Saved",
      since: 0,
      accountId: account._id,
    });
    expect(at).toBeNull();
  });

  it("TAKE BACK with a number and no saved story says there is none, leaving the reading", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(text("undo 1234")));
    expect(replies().at(-1)).toBe("None of your saved stories here has the number 1234.");
    // The reading still waits for its YES.
    expect((await threads(t))[0]!.draft?.step).toBe("yes");
    expect(await accounts(t)).toEqual([]);
  });

  it("a failed save puts the draft back only if no message came since", async () => {
    const t = setup();
    await seedGeorgia(t);
    await deliver(t, delivery(text(SAID)));
    const thread = (await threads(t))[0]!;
    const held = thread.draft!;
    await t.run((ctx) => ctx.db.patch("photonThreads", thread._id, { draft: undefined }));
    await t.mutation(internal.photonData.restoreDraft, {
      spaceId: SPACE,
      rev: thread.rev - 1,
      draft: held,
    });
    expect((await threads(t))[0]!.draft).toBeUndefined();
    await t.mutation(internal.photonData.restoreDraft, {
      spaceId: SPACE,
      rev: thread.rev,
      draft: held,
    });
    expect((await threads(t))[0]!.draft).toEqual(held);
  });

  it("a draft's day runs from when the words arrived, not from when the turn ran", async () => {
    const t = setup();
    await seedGeorgia(t);
    await t.fetch("/photon/webhook", delivery(text(SAID)));
    vi.setSystemTime(Date.now() + 2 * 60 * MINUTE);
    await settle(t);
    const arrived = (await rows(t))[0]!.receivedAt;
    expect(arrived).toBeLessThan(NOW + MINUTE);
    expect((await threads(t))[0]!.draft!.heldSince).toBe(arrived);
  });

  it("STOP as the first text while texting is off records a stopped thread", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    vi.stubEnv("SW_PHOTON", "");
    await deliver(t, delivery(text("STOP")));
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await seats(t))[0]!.state).toBe("released");
    vi.stubEnv("SW_PHOTON", "1");
    await deliver(t, delivery(text(SAID)));
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await rows(t)).every((r) => r.words === undefined)).toBe(true);
    expect(replies()).toEqual([]);
  });

  it("a STOP whose turn runs after texting is switched off still stops", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    const before = replies().length;
    await t.fetch("/photon/webhook", delivery(text("STOP")));
    vi.stubEnv("SW_PHOTON", "");
    await settle(t);
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect((await seats(t))[0]!.state).toBe("released");
    expect(replies()).toHaveLength(before);
  });

  it("a voice note sent with typed STOP stops the thread", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    await deliver(
      t,
      delivery(
        message({
          type: "group",
          parts: [
            { type: "text", format: "plain", text: "STOP" },
            {
              type: "attachment",
              attachmentId: "att_9",
              metadata: { voice: { durationMs: 4000 } },
            },
          ],
        }),
      ),
    );
    expect((await threads(t))[0]).toMatchObject({ stopped: true });
    expect(replies().at(-1)).toBe(LINES.stopped);
    // STOP is acted on at once: the note is not even downloaded.
    expect(sent.some((s) => s.path.includes("/attachments/"))).toBe(false);
    expect(toAssembly()).toEqual([]);
  });

  it("a failed release stays releasing and the sweep retries it", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    releaseFails = true;
    await deliver(t, delivery(text("STOP")));
    const seat = (await seats(t))[0]!;
    expect(seat.state).toBe("releasing");
    releaseFails = false;
    await t.action(internal.photonSeats.sweep, {});
    expect((await seats(t))[0]!.state).toBe("released");
    expect(atPhoton.get(seat.assignmentId)!.released).toBe(true);
  });

  it("a failure to store logs fixed words only and asks Photon to retry", async () => {
    // No component registered, so the hand-off to its queue throws.
    const t = setup(false);
    const response = await t.fetch("/photon/webhook", delivery(text(SAID)));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("retry");
    expect(logged).toEqual(["photon webhook: store failed"]);
    expect(await rows(t)).toEqual([]);
  });
});

const voiceJobs = (t: T) => t.run((ctx) => ctx.db.query("photonVoiceJobs").collect());
/**
 * Loaded inside a test: importing it at the top would load convex/photon.ts, whose component
 * reads PHOTON_* when it loads, before beforeEach sets them.
 */
const voiceModule = () => import("./photonVoice");

/** A thread that has been shown the consent line: one typed text, answered. */
async function consented(t: T) {
  await seedGeorgia(t);
  await optIn(t);
  await deliver(t, delivery(text("hello")));
  expect(replies()[0]).toBe(CONSENT_LINE);
}

describe("photon voice notes", () => {
  it("hears a voice note through AssemblyAI after the consent line, then deletes it there", async () => {
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v1", 9_000)));

    expect(replies().at(-1)).toMatch(/Reply YES to put it on Chastain and Frey\.$/);
    const calls = toAssembly();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/upload",
      "POST /v2/transcript",
      "GET /v2/transcript/tr_1",
      "DELETE /v2/transcript/tr_1",
    ]);
    expect(calls[0]!.body).toEqual({ bytes: "fake-audio-bytes-att_v1".length });
    const request = calls[1]!.body as Record<string, unknown>;
    expect(request.speech_models).toEqual([(await voiceModule()).VOICE_MODEL]);
    expect(request.keyterms_prompt).toContain("Chastain Road");
    // Billing stops at two minutes on every note, whatever length Photon reports.
    expect(request.audio_end_at).toBe(PHOTON_VOICE_MAX_MS);
    expect(calls.every((c) => c.headers.authorization === AAI_KEY)).toBe(true);
    expect(transcripts.get("tr_1")!.deleted).toBe(true);
    expect(await voiceJobs(t)).toEqual([]);

    const note = (await rows(t)).find((r) => r.kind === "voice")!;
    expect(note).toMatchObject({ voiceState: "heard" });
    expect(note.held).toBeUndefined();
    expect(note.words).toBeUndefined();
    const draft = (await threads(t))[0]!.draft!;
    expect(draft.words).toMatch(/Chastain/);
    const stored = await everything(t);
    expect(stored).not.toContain("fake-audio-bytes");
    expectNoneOf(stored);
    expectNoneOf(await componentMessages(t));
    // The opt-in itself sends the number to Photon; nothing after it does.
    const afterOptIn = sent.filter((s) => !s.path.endsWith("/assignments"));
    expectNoneOf(JSON.stringify(afterOptIn.map((s) => s.body)));
    expectNoneOf(logged.join("\n"));
    expect(logged.join("\n")).not.toMatch(/crosswalk|Chastain/);
    expect(await t.query(api.photon.proof, {})).toMatchObject({ voiceHeard: 1 });
  });

  it("a voice note sent before the consent line is not sent to AssemblyAI", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(voiceNote("att_v2", 9_000)));
    expect(replies()).toEqual([CONSENT_LINE, LINES.voiceEarly]);
    expect(toAssembly()).toEqual([]);
    expect(sent.some((s) => s.path.includes("/attachments/"))).toBe(false);
    expect((await rows(t))[0]).toMatchObject({ voiceState: "early" });
  });

  it("a voice note Photon got before the consent line was delivered is not sent to AssemblyAI, even if its webhook comes late", async () => {
    const t = setup();
    await consented(t);
    // Photon got the note at the start, before the line went out; the webhook arrives now.
    await deliver(t, delivery({ ...voiceNote("att_v6"), createdAt: new Date(NOW).toISOString() }));
    expect(toAssembly()).toEqual([]);
    expect(sent.some((s) => s.path.includes("/attachments/"))).toBe(false);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({ voiceState: "early" });
  });

  it("a voice note is not heard while Photon has yet to deliver the consent line", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    messagesStatus = 503;
    await deliver(t, delivery(text("hello")));
    expect((await threads(t))[0]!.consentKey).toBeDefined();
    await deliver(t, delivery(voiceNote("att_v7")));
    expect(toAssembly()).toEqual([]);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({ voiceState: "early" });
  });

  it("a consent line Photon refused is sent again before a voice note is heard", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    messagesStatus = 400;
    await deliver(t, delivery(text("hello")));
    messagesStatus = 202;
    await deliver(t, delivery(voiceNote("att_v8")));
    expect(toAssembly()).toEqual([]);
    expect(replies().filter((r) => r === CONSENT_LINE)).toHaveLength(2);
    expect(replies().at(-1)).toBe(LINES.voiceEarly);
    await deliver(t, delivery(voiceNote("att_v9")));
    expect(
      (await rows(t)).find(
        (r) => r.messageId.endsWith("att_v9") || r.voiceAttachmentId === "att_v9",
      ),
    ).toMatchObject({ voiceState: "heard" });
  });

  it("a consent line no longer found among Photon's sends is sent again before a voice note is heard", async () => {
    const t = setup();
    await consented(t);
    await t.run(async (ctx) => {
      const thread = (await ctx.db.query("photonThreads").collect())[0]!;
      await ctx.db.patch("photonThreads", thread._id, { consentKey: "gone" });
    });
    await deliver(t, delivery(voiceNote("att_v12")));
    expect(toAssembly()).toEqual([]);
    expect(replies().slice(-2)).toEqual([CONSENT_LINE, LINES.voiceEarly]);
  });

  it("a consent line whose send was cancelled is sent again before a voice note is heard", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    messagesStatus = 503;
    await deliver(t, delivery(text("hello")));
    // A newer message cancels the turn's sends still waiting to retry, the line among them.
    await deliver(t, delivery(text("hello again")));
    messagesStatus = 202;
    const key = (await threads(t))[0]!.consentKey;
    await deliver(t, delivery(voiceNote("att_v13")));
    expect(toAssembly()).toEqual([]);
    expect((await threads(t))[0]!.consentKey).not.toBe(key);
    await deliver(t, delivery(voiceNote("att_v14")));
    expect(toAssembly().some((c) => c.path === "/v2/upload")).toBe(true);
  });

  it("YES saves nothing while the consent line Photon refused has not been sent again", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    messagesStatus = 400;
    await deliver(t, delivery(text(SAID)));
    messagesStatus = 202;
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.saved).toBe(0);
    expect(replies().slice(-2)).toEqual([
      CONSENT_LINE,
      "Reply YES to put it on Chastain and Frey.",
    ]);
    // Photon refused the reply that stated the reading too, so a YES to the bare prompt
    // confirms nothing: the reading goes out, and a YES to it saves.
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.saved).toBe(0);
    expect(replies().slice(-2)).toEqual([
      LINES.readAgain,
      "You were turning right from the east on Chastain Rd. Reply YES to put it on Chastain and Frey.",
    ]);
    await deliver(t, delivery(text("YES")));
    expect((await threads(t))[0]!.saved).toBe(1);
  });

  it("a spoken YES heard after a newer text confirms nothing", async () => {
    const t = setup();
    await consented(t);
    await deliver(t, delivery(text(SAID)));
    spoken = "Yes.";
    transcriptStatus = "processing";
    await deliver(t, delivery(voiceNote("att_v15")));
    // A newer account comes in while the YES is still being heard.
    await deliver(t, delivery(text(SAID)));
    transcriptStatus = "completed";
    await settle(t);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "heard",
      voiceLate: true,
    });
    expect((await threads(t))[0]!.saved).toBe(0);
    expect(replies().slice(-2)).toEqual([
      LINES.voiceLate,
      "Reply YES to put it on Chastain and Frey.",
    ]);
  });

  it("a spoken YES whose webhook lands after a text sent later confirms nothing", async () => {
    const t = setup();
    await consented(t);
    await deliver(t, delivery(text(SAID)));
    spoken = "Yes.";
    transcriptStatus = "completed";
    // Photon gets the spoken YES first; its webhook is slow.
    const yes = voiceNote("att_v19");
    vi.advanceTimersByTime(5000);
    // A newer account is sent after the YES, and its webhook lands first.
    await deliver(t, delivery(text(SAID)));
    await deliver(t, delivery(yes));
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "heard",
      voiceLate: true,
    });
    expect((await threads(t))[0]!.saved).toBe(0);
    expect(replies()).toContain(LINES.voiceLate);
  });

  it("STOP while a voice note's file is being checked means it is never downloaded", async () => {
    const t = setup();
    await consented(t);
    onAttachmentInfo = () => t.mutation(internal.photonData.stop, { spaceId: SPACE });
    await deliver(t, delivery(voiceNote("att_v16")));
    expect(sent.some((s) => s.path.endsWith("/content"))).toBe(false);
    expect(toAssembly()).toEqual([]);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "stopped",
    });
  });

  it("texting switched off while a voice note's file is being checked means it is never downloaded", async () => {
    const t = setup();
    await consented(t);
    onAttachmentInfo = async () => vi.stubEnv("SW_PHOTON", "");
    await deliver(t, delivery(voiceNote("att_v18")));
    expect(sent.some((s) => s.path.endsWith("/content"))).toBe(false);
    expect(toAssembly()).toEqual([]);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "stopped",
    });
  });

  it("with texting switched off, a voice note already held is not heard", async () => {
    const t = setup();
    await consented(t);
    await t.fetch("/photon/webhook", delivery(voiceNote("att_v17")));
    vi.stubEnv("SW_PHOTON", "");
    await settle(t);
    expect(toAssembly()).toEqual([]);
    expect(sent.some((s) => s.path.includes("/attachments/"))).toBe(false);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "stopped",
    });
  });

  it("texting switched off while a note is being transcribed keeps none of its words", async () => {
    const t = setup();
    await consented(t);
    spoken = "Turning left I was nearly hit";
    transcriptStatus = "processing";
    await deliver(t, delivery(voiceNote("att_v20")));
    expect(toAssembly().some((s) => s.method === "POST")).toBe(true);
    const before = replies().length;
    const revBefore = (await threads(t))[0]!.rev;
    vi.stubEnv("SW_PHOTON", "");
    transcriptStatus = "completed";
    await settle(t);
    const voice = (await rows(t)).find((r) => r.kind === "voice")!;
    expect(voice).toMatchObject({ voiceState: "stopped" });
    expect(voice.words).toBeUndefined();
    expect(await everything(t)).not.toContain("nearly hit");
    expect((await threads(t))[0]!.rev).toBe(revBefore);
    expect(replies()).toHaveLength(before);
    expect(toAssembly().some((s) => s.method === "DELETE")).toBe(true);
  });

  it("a thread sent the older consent line is sent this one before a voice note is heard", async () => {
    const t = setup();
    await consented(t);
    // As a thread consented before voice notes were heard: no key for the line now in use.
    await t.run(async (ctx) => {
      const thread = (await ctx.db.query("photonThreads").collect())[0]!;
      await ctx.db.patch("photonThreads", thread._id, { consentKey: undefined });
    });
    await deliver(t, delivery(voiceNote("att_v10")));
    expect(toAssembly()).toEqual([]);
    expect(replies().slice(-2)).toEqual([CONSENT_LINE, LINES.voiceEarly]);
    await deliver(t, delivery(voiceNote("att_v11")));
    expect(toAssembly().some((c) => c.path === "/v2/upload")).toBe(true);
  });

  it("every voice note is billed up to two minutes only, whatever length it reports", async () => {
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v3")));
    await deliver(t, delivery(voiceNote("att_v4", 5 * 60_000)));
    await deliver(t, delivery(voiceNote("att_v5", 1_000)));
    const ends = toAssembly()
      .filter((c) => c.path === "/v2/transcript")
      .map((c) => (c.body as { audio_end_at?: number }).audio_end_at);
    expect(ends).toEqual([PHOTON_VOICE_MAX_MS, PHOTON_VOICE_MAX_MS, PHOTON_VOICE_MAX_MS]);
    // Two minutes at $0.21 plus $0.05 an hour.
    expect((await voiceModule()).voiceWorstCaseMicroUsd()).toBe(8667);
  });

  it("voice notes stop at the daily spend cap streaming voice also counts against", async () => {
    // A cent: one note's worst case fits, a second does not.
    vi.stubEnv("SW_DAILY_USD_CAP", "0.01");
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v5", 9_000)));
    await deliver(t, delivery(voiceNote("att_v6", 9_000)));
    expect(toAssembly().filter((c) => c.path === "/v2/upload")).toHaveLength(1);
    // The reading from the first note still waits, so its question is asked again.
    expect(replies().slice(-2)).toEqual([
      LINES.voiceBusy,
      "Reply YES to put it on Chastain and Frey.",
    ]);
    const usage = await t.query(api.speech.usage, {});
    expect(usage.chargedMicroUsd).toBe((await voiceModule()).voiceWorstCaseMicroUsd());
  });

  it("paused or with no daily cap set, a voice note is not heard", async () => {
    const t = setup();
    await consented(t);
    vi.stubEnv("SW_PAUSE", "1");
    await deliver(t, delivery(voiceNote("att_v7", 9_000)));
    expect(replies().at(-1)).toBe(LINES.voiceBusy);
    vi.stubEnv("SW_PAUSE", "");
    vi.stubEnv("SW_DAILY_USD_CAP", "");
    await deliver(t, delivery(voiceNote("att_v8", 9_000)));
    expect(replies().at(-1)).toBe(LINES.voiceBusy);
    expect(toAssembly()).toEqual([]);
  });

  it("a transcript that errors is still deleted, and asks for typed words", async () => {
    transcriptStatus = "error";
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v9", 9_000)));
    expect(replies().at(-1)).toBe(LINES.voiceFailed);
    expect(transcripts.get("tr_1")!.deleted).toBe(true);
    expect(await voiceJobs(t)).toEqual([]);
  });

  it("an attachment that is not audio is not sent to be heard", async () => {
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v10", 9_000, "video/mp4")));
    expect(replies().at(-1)).toBe(LINES.voiceFailed);
    expect(toAssembly()).toEqual([]);
    expect(logged).toContain("photon voice: not heard (attachment)");
  });

  it("a transcript that never finishes is answered, then deleted by the sweep", async () => {
    transcriptStatus = "processing";
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v11", 9_000)));
    // VOICE_POLL_ATTEMPTS checks, VOICE_POLL_MS apart: about two minutes.
    for (let i = 0; i < 3; i++) await settle(t);
    expect(replies().at(-1)).toBe(LINES.voiceFailed);
    expect(await voiceJobs(t)).toHaveLength(1);
    expect(transcripts.get("tr_1")!.deleted).toBe(false);

    vi.advanceTimersByTime((await voiceModule()).VOICE_JOB_GRACE_MS);
    await t.action(internal.photonVoice.sweep, {});
    expect(transcripts.get("tr_1")!.deleted).toBe(true);
    expect(await voiceJobs(t)).toEqual([]);
  });

  it("STOP while a voice note is heard keeps none of its words and answers nothing more", async () => {
    transcriptStatus = "processing";
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v12", 9_000)));
    await deliver(t, delivery(text("STOP")));
    expect(replies().at(-1)).toBe(LINES.stopped);
    const before = replies().length;
    transcriptStatus = "completed";
    await settle(t);
    expect(transcripts.get("tr_1")!.deleted).toBe(true);
    expect(replies()).toHaveLength(before);
    const note = (await rows(t)).find((r) => r.kind === "voice")!;
    expect(note).toMatchObject({ voiceState: "stopped" });
    expect(note.words).toBeUndefined();
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect(await accounts(t)).toEqual([]);
  });

  it("a voice note sent before STOP is never read, even after START", async () => {
    transcriptStatus = "processing";
    const t = setup();
    await consented(t);
    await deliver(t, delivery(voiceNote("att_v14", 9_000)));
    await deliver(t, delivery(text("STOP")));
    await optIn(t, HANDLE, "public", "b".repeat(64));
    await deliver(t, delivery(text("START")));
    expect((await threads(t))[0]!.stopped).toBeUndefined();
    const before = replies().length;
    transcriptStatus = "completed";
    await settle(t);
    expect(transcripts.get("tr_1")!.deleted).toBe(true);
    expect(replies()).toHaveLength(before);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({
      voiceState: "stopped",
    });
    expect((await threads(t))[0]!.draft).toBeUndefined();
  });

  it("the sweep answers a voice note whose hearing stopped part way", async () => {
    const t = setup();
    await consented(t);
    // Received, but its hearing never ran.
    await t.fetch("/photon/webhook", delivery(voiceNote("att_v13", 9_000)));
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.name.includes("photonVoice")) await ctx.scheduler.cancel(job._id);
      }
    });
    vi.advanceTimersByTime((await voiceModule()).VOICE_JOB_GRACE_MS + MINUTE);
    await t.action(internal.photonVoice.sweep, {});
    await settle(t);
    expect((await rows(t)).find((r) => r.kind === "voice")).toMatchObject({ voiceState: "failed" });
    expect(replies().at(-1)).toBe(LINES.voiceFailed);
    expect(toAssembly()).toEqual([]);
  });
});

describe("photon seats", () => {
  it("opt-in returns only the line, stores only an HMAC, and reuses the seat", async () => {
    const t = setup();
    const first = await optIn(t, "(678) 555-0123");
    expect(first).toEqual({ ok: true, line: LINE });
    const create = sent.find((s) => s.method === "POST")!;
    expect(create.body).toEqual({ handle: HANDLE });
    expect(create.headers["idempotency-key"]).toBeDefined();

    expect(await optIn(t, "+16785550123")).toEqual(first);
    expect(sent.filter((s) => s.method === "POST")).toHaveLength(1);
    const held = await seats(t);
    expect(held).toHaveLength(1);
    expect(held[0]!.handleKey).toMatch(/^[0-9a-f]{64}$/);
    expectNoneOf(await everything(t));
  });

  it("accepts an email handle", async () => {
    const t = setup();
    expect(await optIn(t, "Planted.Person@Example.com")).toMatchObject({ ok: true });
    expect(sent[0]!.body).toEqual({ handle: EMAIL_HANDLE });
    expectNoneOf(await everything(t));
  });

  it("refuses a malformed number without calling Photon", async () => {
    const t = setup();
    expect(await optIn(t, "12345")).toEqual({ ok: false, reason: "BAD_NUMBER" });
    expect(sent).toEqual([]);
  });

  it("a Photon refusal logs no number and holds no seat", async () => {
    const t = setup();
    createMode = "refuse";
    const out = await optIn(t);
    expect(out).toEqual({ ok: false, reason: "UPSTREAM" });
    expectNoneOf(JSON.stringify(out));
    expect(logged.length).toBeGreaterThan(0);
    expectNoneOf(logged.join("\n"));
    expect(await seats(t)).toEqual([]);
  });

  it("a lost create answer keeps the seat, and the retry sends the same key", async () => {
    const t = setup();
    createMode = "lost";
    expect(await optIn(t)).toEqual({ ok: false, reason: "UPSTREAM" });
    expect((await seats(t))[0]!.state).toBe("creating");
    expectNoneOf(logged.join("\n"));
    createMode = "ok";
    expect(await optIn(t)).toMatchObject({ ok: true, line: LINE });
    const keys = sent.filter((s) => s.method === "POST").map((s) => s.headers["idempotency-key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(atPhoton.size).toBe(1);
    expect((await seats(t))[0]).toMatchObject({ state: "pending", assignmentId: "asg_1" });
  });

  it("the sweep adopts an assignment whose answer was lost", async () => {
    const t = setup();
    createMode = "lost";
    await optIn(t);
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    expect((await seats(t))[0]).toMatchObject({ state: "pending", assignmentId: "asg_1" });
    expect(atPhoton.get("asg_1")!.released).toBe(false);
  });

  it("the sweep adopts a lost assignment even after the person has texted", async () => {
    const t = setup();
    await seedGeorgia(t);
    createMode = "lost";
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    expect((await seats(t))[0]).toMatchObject({ state: "active", assignmentId: "" });
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    expect((await seats(t))[0]).toMatchObject({ state: "active", assignmentId: "asg_1" });
    expect(atPhoton.get("asg_1")!.released).toBe(false);
  });

  it("the sweep releases an assignment no seat knows", async () => {
    const t = setup();
    const stray = madeAtPhoton("+14045550177");
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    expect(atPhoton.get(stray)!.released).toBe(true);
    expectNoneOf(logged.join("\n"));
  });

  it("no ask from the site changes a seat or its thread, from either room or any device", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    texted.add(HANDLE);
    await deliver(t, delivery(text(SAID)));
    const seatsBefore = await seats(t);
    const threadsBefore = await threads(t);
    // The answer is the same for every caller: the line, and nothing about the person.
    for (const [room, key] of [
      ["public", KEY],
      ["judge", KEY],
      ["judge", "b".repeat(64)],
    ] as const) {
      expect(await optIn(t, HANDLE, room, key)).toEqual({ ok: true, line: LINE });
    }
    expect(await seats(t)).toEqual(seatsBefore);
    expect(await threads(t)).toEqual(threadsBefore);
    await deliver(t, delivery(text("YES")));
    expect(await accounts(t)).toHaveLength(1);
    expect((await accounts(t))[0]).toMatchObject({ engine: "thread" });
  });

  it("a first text keeps a seat active through settle and an expiry release", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await deliver(t, delivery(text(SAID)));
    const seat = (await seats(t))[0]!;
    await t.mutation(internal.photonSeats.settle, {
      seatId: seat._id,
      assignmentId: seat.assignmentId,
    });
    vi.setSystemTime(Date.now() + PHOTON_PENDING_MS + MINUTE);
    await t.action(internal.photonSeats.release, { seatId: seat._id, reason: "expire" });
    expect((await seats(t))[0]!.state).toBe("active");
    expect(atPhoton.get(seat.assignmentId)!.released).toBe(false);
  });

  it("caps one device at three asks an hour", async () => {
    const t = setup();
    for (let i = 0; i < 3; i++) await optIn(t, `+1678555010${i}`);
    expect(await optIn(t, "+16785550109")).toEqual({ ok: false, reason: "SLOW_DOWN" });
  });

  it("a used-up public daily window leaves the judge room's", async () => {
    const t = setup();
    for (let i = 0; i < 40; i++) {
      const c = await t.mutation(internal.photonSeats.claim, {
        keyHash: `${i}`.padStart(64, "d"),
        handleKey: `${i}`.padStart(64, "e"),
        room: "public",
      });
      // Each ask takes a slot; releasing the seat gives back the place, not the slot.
      if (c.ok) await t.mutation(internal.photonSeats.markReleased, { seatId: c.seatId });
    }
    expect(await optIn(t)).toEqual({ ok: false, reason: "BUSY" });
    expect(await optIn(t, HANDLE, "judge", "b".repeat(64))).toMatchObject({ ok: true });
  });

  it("Photon refusals do not use up the daily window", async () => {
    const t = setup();
    createMode = "refuse";
    for (let i = 0; i < 45; i++) {
      expect(await optIn(t, HANDLE, "public", `${i}`.padStart(64, "d"))).toEqual({
        ok: false,
        reason: "UPSTREAM",
      });
    }
    createMode = "ok";
    expect(await optIn(t)).toMatchObject({ ok: true });
  });

  it("a retry renews a creating seat, so the sweep keeps it while Photon answers", async () => {
    const t = setup();
    createMode = "lost";
    await optIn(t);
    vi.setSystemTime(Date.now() + PHOTON_PENDING_MS - MINUTE);
    await optIn(t);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    await t.mutation(internal.photonSeats.expireHeld, { now: Date.now() });
    expect((await seats(t))[0]!.state).toBe("creating");
  });

  it("a seat removed while Photon answers hands out no line", async () => {
    const t = setup();
    const c = await t.mutation(internal.photonSeats.claim, {
      keyHash: KEY,
      handleKey: "e".repeat(64),
      room: "public",
    });
    if (!c.ok) throw new Error("claim refused");
    await t.run((ctx) => ctx.db.delete("photonSeats", c.seatId));
    expect(
      await t.mutation(internal.photonSeats.settle, { seatId: c.seatId, assignmentId: "a" }),
    ).toBe(false);
  });

  it("refusals for full seats do not use up the daily window", async () => {
    const t = setup();
    const filled = await t.run(async (ctx) => {
      const ids = [];
      for (let i = 0; i < PHOTON_SEATS.public; i++) {
        ids.push(
          await ctx.db.insert("photonSeats", {
            assignmentId: `asg_seed_${i}`,
            handleKey: `${i}`.padStart(64, "0"),
            room: "public",
            state: "pending",
            createdAt: Date.now(),
          }),
        );
      }
      return ids;
    });
    for (let i = 0; i < 45; i++) {
      const c = await t.mutation(internal.photonSeats.claim, {
        keyHash: `${i}`.padStart(64, "d"),
        handleKey: `${i}`.padStart(64, "e"),
        room: "public",
      });
      expect(c).toEqual({ ok: false, reason: "FULL" });
    }
    await t.run((ctx) => ctx.db.delete("photonSeats", filled[0]!));
    expect(await optIn(t)).toMatchObject({ ok: true });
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
          createdAt: Date.now(),
        });
      }
    });
    expect(await optIn(t)).toEqual({ ok: false, reason: "FULL" });
    expect(await optIn(t, HANDLE, "judge", "b".repeat(64))).toMatchObject({ ok: true });
  });

  it("the sweep releases unused seats after 30 minutes and deletes held words after 23 hours", async () => {
    const t = setup();
    await seedGeorgia(t);
    await optIn(t);
    await optIn(t, "+14045550177", "public", "c".repeat(64));
    await deliver(t, delivery(text(SAID)));

    vi.setSystemTime(Date.now() + PHOTON_PENDING_MS + MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    // The texted seat stays (30 days); the never-texted one is released.
    expect((await seats(t)).map((s) => s.state).sort()).toEqual(["active", "released"]);
    expect((await threads(t))[0]!.draft).toBeDefined();

    vi.setSystemTime(NOW + PHOTON_HOLD_MS + MINUTE);
    await t.action(internal.photonSeats.sweep, {});
    expect((await threads(t))[0]!.draft).toBeUndefined();
    expect((await rows(t)).every((r) => r.words === undefined)).toBe(true);
  });
});

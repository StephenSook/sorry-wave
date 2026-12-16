import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { PRICE_USD_PER_HOUR, SPEECH_MODEL, worstCaseMicroUsd } from "./speech";

const KEY = "aai-test-key-not-real";
const TOKEN = "tok-abc123-secret";
const DEVICE = "a".repeat(64);

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

type Call = { url: string; init: RequestInit };

function stubAssembly(status = 200): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = status === 200 ? { token: TOKEN, expires_in_seconds: 60 } : { error: "no" };
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.stubEnv("ASSEMBLYAI_API_KEY", KEY);
  vi.stubEnv("SW_PAUSE", "");
  vi.stubEnv("SW_DAILY_USD_CAP", "5");
  // The rate limiter starts each fixed window at a random point in its period when
  // no start is configured, so a test's mints could straddle a window edge. Pin the
  // start to "now" so every window in a test runs its full length.
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("speech.mintToken", () => {
  it("mints a short, streaming-only token with the key kept on the server", async () => {
    const t = setup();
    const calls = stubAssembly();
    const result = await t.action(api.speech.mintToken, { keyHash: DEVICE });
    expect(result).toEqual({
      ok: true,
      token: TOKEN,
      expiresInSeconds: 60,
      maxSessionSeconds: 180,
      model: "assemblyai-stt-3-7-realtime",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://token.assemblyai.com/v1/token");
    expect(calls[0].init.method).toBe("POST");
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe(KEY);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      product: "streaming",
      expires_in_seconds: 60,
      max_session_duration_seconds: 180,
      access: {
        tts: { enabled: false },
        speech_to_speech: { enabled: false },
        llm_gateway: { enabled: false },
        sync: { enabled: false },
        dictation: { enabled: false },
      },
    });
  });

  it("refuses the 4th mint from one device inside a minute, with retryAfter", async () => {
    const t = setup();
    stubAssembly();
    for (let i = 0; i < 3; i++) {
      expect((await t.action(api.speech.mintToken, { keyHash: DEVICE })).ok).toBe(true);
    }
    const fourth = await t.action(api.speech.mintToken, { keyHash: DEVICE });
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) {
      expect(fourth.reason).toBe("DEVICE_LIMIT");
      expect(fourth.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("refuses the 5th mint in a minute across all devices", async () => {
    const t = setup();
    const calls = stubAssembly();
    for (let i = 0; i < 4; i++) {
      const device = String(i).repeat(64);
      expect((await t.action(api.speech.mintToken, { keyHash: device })).ok).toBe(true);
    }
    const fifth = await t.action(api.speech.mintToken, { keyHash: "e".repeat(64) });
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.reason).toBe("BUSY");
    expect(calls).toHaveLength(4);
  });

  it("a refused mint does not use up the other limits", async () => {
    const t = setup();
    stubAssembly();
    for (let i = 0; i < 3; i++) await t.action(api.speech.mintToken, { keyHash: DEVICE });
    // Two more refusals from the same device must not spend the global window.
    await t.action(api.speech.mintToken, { keyHash: DEVICE });
    await t.action(api.speech.mintToken, { keyHash: DEVICE });
    const other = await t.action(api.speech.mintToken, { keyHash: "b".repeat(64) });
    expect(other.ok).toBe(true);
  });

  it("refuses a mint once the day's worst-case spend would pass SW_DAILY_USD_CAP", async () => {
    const t = setup();
    const calls = stubAssembly();
    // A token can bill at most 180 s at $0.84 an hour (dearest model, every add-on), $0.042,
    // so $0.084 allows exactly two.
    vi.stubEnv("SW_DAILY_USD_CAP", "0.084");
    for (let i = 0; i < 2; i++) {
      const device = String(i).repeat(64);
      expect((await t.action(api.speech.mintToken, { keyHash: device })).ok).toBe(true);
    }
    const third = await t.action(api.speech.mintToken, { keyHash: "c".repeat(64) });
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.reason).toBe("SPEND_LIMIT");
      expect(third.retryAfterMs).toBeGreaterThan(0);
    }
    expect(calls).toHaveLength(2);
  });

  it("refuses every mint when SW_DAILY_USD_CAP is missing or not a positive number", async () => {
    const t = setup();
    const calls = stubAssembly();
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const bad of ["", "abc", "0", "-1", "NaN", "Infinity"]) {
      vi.stubEnv("SW_DAILY_USD_CAP", bad);
      expect(await t.action(api.speech.mintToken, { keyHash: DEVICE })).toEqual({
        ok: false,
        reason: "SPEND_LIMIT",
      });
    }
    expect(calls).toHaveLength(0);
  });

  it("charges each token as if the client chose the dearest model and every paid add-on", () => {
    expect(PRICE_USD_PER_HOUR[SPEECH_MODEL]).toBeGreaterThan(0);
    expect(worstCaseMicroUsd()).toBe(42000);
    for (const price of Object.values(PRICE_USD_PER_HOUR)) {
      expect(worstCaseMicroUsd()).toBeGreaterThanOrEqual(Math.round((180 * price * 1e6) / 3600));
    }
  });

  it("refuses every mint while SW_PAUSE=1, without calling AssemblyAI", async () => {
    const t = setup();
    const calls = stubAssembly();
    vi.stubEnv("SW_PAUSE", "1");
    const result = await t.action(api.speech.mintToken, { keyHash: DEVICE });
    expect(result).toEqual({ ok: false, reason: "PAUSED" });
    expect(calls).toHaveLength(0);
  });

  it("reports UPSTREAM when AssemblyAI refuses, and never logs the key or token", async () => {
    const t = setup();
    stubAssembly(500);
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const failed = await t.action(api.speech.mintToken, { keyHash: DEVICE });
    expect(failed).toEqual({ ok: false, reason: "UPSTREAM" });
    stubAssembly(200);
    expect((await t.action(api.speech.mintToken, { keyHash: DEVICE })).ok).toBe(true);
    const logged = JSON.stringify(logs.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain(KEY);
  });

  it("refuses when the server has no key", async () => {
    const t = setup();
    const calls = stubAssembly();
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.action(api.speech.mintToken, { keyHash: DEVICE })).toEqual({
      ok: false,
      reason: "UPSTREAM",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects a device key hash that is not hex", async () => {
    const t = setup();
    stubAssembly();
    await expect(t.action(api.speech.mintToken, { keyHash: "not-a-hash" })).rejects.toThrow(
      "keyHash must be 32 to 64 lowercase hex characters",
    );
  });
});

describe("speech.usage", () => {
  it("starts empty, with the session limit and the cap", async () => {
    const t = setup();
    expect(await t.query(api.speech.usage, {})).toEqual({
      sessions: 0,
      sessionLimit: 300,
      chargedMicroUsd: 0,
      capMicroUsd: 5_000_000,
    });
  });

  it("counts each charged session at its worst case, a failed upstream included", async () => {
    const t = setup();
    stubAssembly();
    await t.action(api.speech.mintToken, { keyHash: DEVICE });
    await t.action(api.speech.mintToken, { keyHash: "b".repeat(64) });
    vi.unstubAllGlobals();
    stubAssembly(500);
    expect(await t.action(api.speech.mintToken, { keyHash: "c".repeat(64) })).toEqual({
      ok: false,
      reason: "UPSTREAM",
    });
    expect(await t.query(api.speech.usage, {})).toEqual({
      sessions: 3,
      sessionLimit: 300,
      chargedMicroUsd: 3 * worstCaseMicroUsd(),
      capMicroUsd: 5_000_000,
    });
  });

  it("reads empty once the day window has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t = setup();
      stubAssembly();
      await t.action(api.speech.mintToken, { keyHash: DEVICE });
      expect((await t.query(api.speech.usage, {})).sessions).toBe(1);
      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);
      expect(await t.query(api.speech.usage, {})).toMatchObject({
        sessions: 0,
        chargedMicroUsd: 0,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports no charge and no cap when SW_DAILY_USD_CAP is unset", async () => {
    vi.stubEnv("SW_DAILY_USD_CAP", "");
    const t = setup();
    expect(await t.query(api.speech.usage, {})).toEqual({
      sessions: 0,
      sessionLimit: 300,
      chargedMicroUsd: null,
      capMicroUsd: null,
    });
  });
});

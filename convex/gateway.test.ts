import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { GATEWAY_TIMEOUT_MS, GATEWAY_WORST_CASE_MICRO_USD } from "./gateway";
import { GATEWAY_MODEL, GATEWAY_URL } from "./parse/gatewayCheck";
import schema from "./schema";
import { modules } from "./test.setup";

const KEY = "aai-test-key-not-real";
const DEVICE = "b".repeat(64);
const SAID = "A car coming down on Frey was turning right and almost hit me.";
const ARGS = { keyHash: DEVICE, corner: "ga-chastain-frey", text: SAID };

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

function answer(proposal: Record<string, string>) {
  return {
    choices: [{ message: { role: "assistant", content: JSON.stringify(proposal) } }],
    usage: { input_tokens: 300, output_tokens: 50, total_tokens: 350 },
  };
}

const FREY_RIGHT = {
  kind: "movement",
  fromStreet: "frey",
  fromQuote: "on Frey",
  movement: "RIGHT",
  movementQuote: "turning right",
};

function stubGateway(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.stubEnv("ASSEMBLYAI_API_KEY", KEY);
  vi.stubEnv("SW_PAUSE", "");
  vi.stubEnv("SW_DAILY_USD_CAP", "5");
  vi.stubEnv("SW_GATEWAY", "1");
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("gateway.check", () => {
  it("calls no Gateway host when the switch is off", async () => {
    vi.stubEnv("SW_GATEWAY", "");
    const calls = stubGateway(answer(FREY_RIGHT));
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({ ok: false, reason: "OFF" });
    expect(calls).toHaveLength(0);
  });

  it("returns a checked proposal, sending the key only to the Gateway", async () => {
    const calls = stubGateway(answer(FREY_RIGHT));
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({
      ok: true,
      fromStreet: "frey",
      movement: "RIGHT",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GATEWAY_URL);
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe(KEY);
    const sent = JSON.parse(String(calls[0].init.body));
    expect(sent.model).toBe(GATEWAY_MODEL);
    expect(JSON.stringify(sent)).not.toContain(KEY);
  });

  it("refuses the corner's other street when the person named only Frey", async () => {
    stubGateway(answer({ ...FREY_RIGHT, fromStreet: "chastain", fromQuote: "on Chastain" }));
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({
      ok: false,
      reason: "REFUSED",
    });
  });

  it("gives up after the timeout instead of holding the arrow", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );
    const pending = setup().action(api.gateway.check, ARGS);
    await vi.advanceTimersByTimeAsync(GATEWAY_TIMEOUT_MS + 1);
    expect(await pending).toEqual({ ok: false, reason: "TIMEOUT" });
  });

  it("reports an upstream error and a non-JSON answer without throwing", async () => {
    stubGateway({ code: 500, message: "upstream" }, 500);
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({
      ok: false,
      reason: "UPSTREAM",
    });
    stubGateway({ choices: [{ message: { content: "not json" } }] });
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({
      ok: false,
      reason: "REFUSED",
    });
  });

  it("refuses before any call when the day's spend cap cannot cover a check", async () => {
    vi.stubEnv("SW_DAILY_USD_CAP", String((GATEWAY_WORST_CASE_MICRO_USD - 1) / 1_000_000));
    const calls = stubGateway(answer(FREY_RIGHT));
    expect(await setup().action(api.gateway.check, ARGS)).toMatchObject({
      ok: false,
      reason: "SPEND_LIMIT",
    });
    expect(calls).toHaveLength(0);
  });

  it("refuses while paused, and when no cap is set, without a call", async () => {
    const calls = stubGateway(answer(FREY_RIGHT));
    vi.stubEnv("SW_PAUSE", "1");
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({ ok: false, reason: "PAUSED" });
    vi.stubEnv("SW_PAUSE", "");
    vi.stubEnv("SW_DAILY_USD_CAP", "");
    expect(await setup().action(api.gateway.check, ARGS)).toEqual({
      ok: false,
      reason: "SPEND_LIMIT",
    });
    expect(calls).toHaveLength(0);
  });

  it("limits one device to 6 checks in a burst", async () => {
    const t = setup();
    stubGateway(answer(FREY_RIGHT));
    for (let i = 0; i < 6; i++) {
      expect(await t.action(api.gateway.check, ARGS)).toMatchObject({ ok: true });
    }
    expect(await t.action(api.gateway.check, ARGS)).toMatchObject({
      ok: false,
      reason: "DEVICE_LIMIT",
    });
  });

  it("rejects a bad device key, an unknown corner and an empty turn", async () => {
    const t = setup();
    stubGateway(answer(FREY_RIGHT));
    await expect(t.action(api.gateway.check, { ...ARGS, keyHash: "x" })).rejects.toThrow();
    await expect(t.action(api.gateway.check, { ...ARGS, corner: "nope" })).rejects.toThrow();
    await expect(t.action(api.gateway.check, { ...ARGS, text: "  " })).rejects.toThrow();
  });
});

import { convexTest } from "convex-test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import {
  CHECK_IN_TIMEOUT_MS,
  CLERK_SWEEP_MONITOR_CONFIG,
  checkInUrl,
  sendCheckIn,
  withCheckIns,
} from "./sentryCron";

const DSN = "https://abc123publickey@o4500.ingest.us.sentry.io/4511";
const URL_ = "https://o4500.ingest.us.sentry.io/api/4511/cron/clerk-sweep/abc123publickey/";

type Call = { url: string; body: { status: string; monitor_config?: unknown } };

function stubSentry(status = 202): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("", { status });
    }),
  );
  return calls;
}

const query = (call: Call) => Object.fromEntries(new URL(call.url).searchParams);
const base = (call: Call) => call.url.split("?")[0];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("checkInUrl", () => {
  it("builds the HTTP check-in URL from a DSN", () => {
    expect(checkInUrl(DSN, "clerk-sweep")).toBe(URL_);
    expect(checkInUrl(` ${DSN}/ `, "clerk-sweep")).toBe(URL_);
  });

  it.each([
    undefined,
    "",
    "   ",
    "not a url",
    "http://abc@o1.ingest.sentry.io/4511",
    "https://o1.ingest.sentry.io/4511",
    "https://abc@o1.ingest.sentry.io/",
    "https://abc@o1.ingest.sentry.io/not-a-project",
  ])("is null for %j", (dsn) => {
    expect(checkInUrl(dsn, "clerk-sweep")).toBeNull();
  });
});

describe("withCheckIns", () => {
  it("sends in_progress with the monitor config, then ok, under one check-in id", async () => {
    const calls = stubSentry();
    expect(await withCheckIns(URL_, async () => 7)).toBe(7);
    expect(calls.map((c) => query(c).status)).toEqual(["in_progress", "ok"]);
    expect(calls.map(base)).toEqual([URL_, URL_]);
    const ids = calls.map((c) => query(c).check_in_id);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(calls[0].body).toEqual({
      status: "in_progress",
      monitor_config: CLERK_SWEEP_MONITOR_CONFIG,
    });
    expect(calls[1].body).toEqual({ status: "ok" });
    expect(CLERK_SWEEP_MONITOR_CONFIG.schedule).toEqual({
      type: "interval",
      value: 10,
      unit: "minute",
    });
  });

  it("sends error and rethrows the job's own error", async () => {
    const calls = stubSentry();
    const boom = new Error("sweep failed");
    await expect(withCheckIns(URL_, () => Promise.reject(boom))).rejects.toBe(boom);
    expect(calls.map((c) => query(c).status)).toEqual(["in_progress", "error"]);
    expect(query(calls[1]).check_in_id).toBe(query(calls[0]).check_in_id);
  });

  it("runs the job and sends nothing with no URL", async () => {
    const calls = stubSentry();
    expect(await withCheckIns(null, async () => 3)).toBe(3);
    expect(calls).toHaveLength(0);
  });

  it("still runs the job when Sentry refuses or is unreachable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubSentry(500);
    expect(await withCheckIns(URL_, async () => 1)).toBe(1);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    expect(await withCheckIns(URL_, async () => 2)).toBe(2);
  });
});

describe("sendCheckIn", () => {
  it("gives up after the timeout instead of holding the sweep", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );
    const sent = sendCheckIn(URL_, "00000000-0000-4000-8000-000000000000", "ok");
    await vi.advanceTimersByTimeAsync(CHECK_IN_TIMEOUT_MS);
    expect(await sent).toBe(false);
  });
});

describe("sentryCron.clerkSweep", () => {
  it("runs the sweep between two check-ins when SENTRY_DSN is set", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const calls = stubSentry();
    const t = convexTest(schema, modules);
    rateLimiter.register(t);
    expect(await t.action(internal.sentryCron.clerkSweep, {})).toBe(0);
    expect(calls.map((c) => `${base(c)} ${query(c).status}`)).toEqual([
      `${URL_} in_progress`,
      `${URL_} ok`,
    ]);
  });

  it("runs the sweep and sends nothing without SENTRY_DSN", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    const calls = stubSentry();
    const t = convexTest(schema, modules);
    rateLimiter.register(t);
    expect(await t.action(internal.sentryCron.clerkSweep, {})).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

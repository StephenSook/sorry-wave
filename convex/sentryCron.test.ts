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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Call = {
  url: string;
  type: string | null;
  body: { check_in_id?: string; status: string; monitor_config?: unknown };
};

function stubSentry(status = 202): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const type = new Headers(init.headers).get("content-type");
      calls.push({ url, type, body: JSON.parse(String(init.body)) });
      return new Response("", { status });
    }),
  );
  return calls;
}

/**
 * What Sentry reads of a check-in. Its route takes a JSON request's values from the body alone and
 * ignores the query (getsentry/relay, relay-server/src/endpoints/monitor.rs), so these tests read
 * the body alone too. An id sent only in the query once passed here and never reached Sentry.
 */
function read(call: Call) {
  expect(call.type).toBe("application/json");
  expect(call.url, "nothing in the query, where Sentry would not see it").not.toContain("?");
  return call.body;
}

/** The one real id that every one of these check-ins carries. */
function oneId(calls: Call[]): string {
  const ids = calls.map((c) => read(c).check_in_id);
  expect(ids[0]).toMatch(UUID);
  expect(new Set(ids).size, "one id for both check-ins").toBe(1);
  return ids[0]!;
}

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
    expect(calls.map((c) => c.url)).toEqual([URL_, URL_]);
    const id = read(calls[0]).check_in_id;
    expect(id).toMatch(UUID);
    expect(calls.map(read)).toEqual([
      { check_in_id: id, status: "in_progress", monitor_config: CLERK_SWEEP_MONITOR_CONFIG },
      { check_in_id: id, status: "ok" },
    ]);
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
    const id = read(calls[0]).check_in_id;
    expect(id).toMatch(UUID);
    expect(calls.map(read)).toEqual([
      { check_in_id: id, status: "in_progress", monitor_config: CLERK_SWEEP_MONITOR_CONFIG },
      { check_in_id: id, status: "error" },
    ]);
  });

  it("gives each run its own id, and logs it once", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const calls = stubSentry();
    await withCheckIns(URL_, async () => 1);
    await withCheckIns(URL_, async () => 2);
    const ids = calls.map((c) => read(c).check_in_id);
    expect(ids).toEqual([ids[0], ids[0], ids[2], ids[2]]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(log.mock.calls).toEqual([
      [`sentryCron: check-in ${ids[0]}`],
      [`sentryCron: check-in ${ids[2]}`],
    ]);
  });

  it("logs no id that Sentry refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    stubSentry(500);
    await withCheckIns(URL_, async () => 1);
    expect(log).not.toHaveBeenCalled();
  });

  it("still runs the job once, and closes the run, when the log line fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {
      throw new Error("no log");
    });
    const calls = stubSentry();
    const run = vi.fn(async () => 5);
    expect(await withCheckIns(URL_, run)).toBe(5);
    expect(run).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => read(c).status)).toEqual(["in_progress", "ok"]);
    oneId(calls);
  });

  it("runs the job and sends nothing with no URL", async () => {
    const calls = stubSentry();
    expect(await withCheckIns(null, async () => 3)).toBe(3);
    expect(calls).toHaveLength(0);
  });

  it("still runs the job when Sentry refuses or is unreachable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubSentry(500);
    expect(await withCheckIns(URL_, async () => 1)).toBe(1);
    expect(calls).toHaveLength(2);
    oneId(calls);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    expect(await withCheckIns(URL_, async () => 2)).toBe(2);
    // The log says what failed, never the address (it holds the DSN's key) or the error's text.
    const lines = error.mock.calls.flat().join("\n");
    expect(lines).toContain("in_progress check-in got HTTP 500");
    expect(lines).toContain("ok check-in did not complete (TypeError)");
    expect(lines).not.toMatch(/abc123publickey|ingest|network down/);
  });
});

describe("sendCheckIn", () => {
  const ID = "00000000-0000-4000-8000-000000000000";
  const fails = () => {
    throw new Error("failed inside");
  };
  const stubFetch = (answer: () => unknown) => {
    const fetch = vi.fn(answer);
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const errorLineFails = () => vi.spyOn(console, "error").mockImplementation(fails);

  // Each breaks one step and returns its mock, with how often the step must have been reached.
  it.each<[string, number, () => { mock: { calls: unknown[][] } }]>([
    ["the request rejects", 1, () => stubFetch(async () => fails())],
    ["fetch itself throws", 1, () => stubFetch(fails)],
    ["there is no answer to read", 1, () => stubFetch(async () => undefined)],
    ["the body cannot be written", 1, () => vi.spyOn(JSON, "stringify").mockImplementation(fails)],
    ["the id's log line throws", 1, () => vi.spyOn(console, "log").mockImplementation(fails)],
    [
      "Sentry refuses and the error line throws",
      2,
      () => {
        stubSentry(500);
        return errorLineFails();
      },
    ],
    [
      "the request rejects and the error line throws",
      1,
      () => {
        stubFetch(async () => fails());
        return errorLineFails();
      },
    ],
  ])("returns false and never throws when %s", async (_, times, breakStep) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubSentry();
    const step = breakStep();
    const sent = await sendCheckIn(URL_, ID, "in_progress").catch((e: unknown) => e);
    const reached = step.mock.calls.length;
    vi.restoreAllMocks();
    expect(sent).toBe(false);
    expect(reached, "the broken step was reached").toBeGreaterThanOrEqual(times);
  });

  it("leaves no timer behind, sent or not", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubSentry();
    expect(await sendCheckIn(URL_, ID, "ok")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    stubFetch(async () => fails());
    expect(await sendCheckIn(URL_, ID, "ok")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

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
    const sent = sendCheckIn(URL_, ID, "ok");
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
    expect(calls.map((c) => `${c.url} ${read(c).status}`)).toEqual([
      `${URL_} in_progress`,
      `${URL_} ok`,
    ]);
    const first = oneId(calls);
    expect(await t.action(internal.sentryCron.clerkSweep, {})).toBe(0);
    expect(calls).toHaveLength(4);
    expect(oneId(calls.slice(2)), "each sweep has its own id").not.toBe(first);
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

import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "./schema";
import { modules } from "./test.setup";
import { MODEL_FETCH_TIMEOUT_MS, MODEL_MAX_BYTES, MODEL_SLUGS, modelContentType } from "./models";
import { CORNER_SLUGS } from "../src/routes/corners";

const SITE = "https://site.example";
const BYTES = new Uint8Array([80, 75, 3, 4, 9, 8, 7]);

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

function upstream(response: () => Response | Promise<Response>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return response();
    }),
  );
  return calls;
}

const okFile = () =>
  new Response(BYTES, {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(BYTES.length),
      "set-cookie": "a=b",
    },
  });

beforeEach(() => {
  vi.stubEnv("CONVEX_SITE_URL", SITE);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("lists the same corners as the site", () => {
  expect([...MODEL_SLUGS].sort()).toEqual([...CORNER_SLUGS].sort());
});

it("names a content type only for the eight model files", () => {
  expect(modelContentType("chi-halsted-roosevelt.usdz")).toBe("model/vnd.usdz+zip");
  expect(modelContentType("ga-chastain-frey-ar.glb")).toBe("model/gltf-binary");
  expect(modelContentType("ga-frey-skipspann.usdz")).toBe("model/vnd.usdz+zip");
  expect(modelContentType("ga-frey-skipspann-ar.glb")).toBe("model/gltf-binary");
  for (const name of [
    "ga-frey-skipspann.glb",
    "chi-halsted-roosevelt.glb",
    "chi-halsted-roosevelt-ar.usdz",
    "x.usdz",
    "../.env",
    "",
  ])
    expect(modelContentType(name)).toBeNull();
});

it("serves an allowed usdz from the site's own URL with the AR Quick Look type", async () => {
  const calls = upstream(okFile);
  const response = await setup().fetch("/models/chi-halsted-roosevelt.usdz", { method: "GET" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("model/vnd.usdz+zip");
  expect(response.headers.get("content-length")).toBe(String(BYTES.length));
  expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
  expect(calls).toEqual([SITE + "/models/chi-halsted-roosevelt.usdz"]);
});

it("serves the plain AR glb with the glTF binary type", async () => {
  upstream(okFile);
  const response = await setup().fetch("/models/nyc-atlantic-flatbush-ar.glb", { method: "GET" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("model/gltf-binary");
});

it("refuses any name outside the eight model files without fetching", async () => {
  const calls = upstream(okFile);
  const t = setup();
  for (const path of [
    "/models/chi-halsted-roosevelt.glb",
    "/models/x.usdz",
    "/models/%2e%2e%2f.env",
    "/models/sub/chi-halsted-roosevelt.usdz",
    "/models/",
  ])
    expect((await t.fetch(path, { method: "GET" })).status).toBe(404);
  expect(calls).toEqual([]);
});

it("answers 502 when the static site does not return the file", async () => {
  const t = setup();
  const answers: (() => Response | Promise<Response>)[] = [
    () => new Response("missing", { status: 404 }),
    () =>
      new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }),
    () => Promise.reject(new Error("network down")),
  ];
  for (const answer of answers) {
    upstream(answer);
    const response = await t.fetch("/models/ga-chastain-frey.usdz", { method: "GET" });
    expect(response.status).toBe(502);
  }
});

it("refuses an HTML page whatever the case of its content type", async () => {
  upstream(
    () =>
      new Response("<!doctype html>", {
        status: 200,
        headers: { "content-type": " Text/HTML; charset=utf-8" },
      }),
  );
  const response = await setup().fetch("/models/ga-chastain-frey.usdz", { method: "GET" });
  expect(response.status).toBe(502);
});

it("refuses a body over the size cap, declared or not", async () => {
  const t = setup();
  const big = new Uint8Array(MODEL_MAX_BYTES + 1);
  const answers: (() => Response)[] = [
    () =>
      new Response(BYTES, {
        status: 200,
        headers: { "content-length": String(MODEL_MAX_BYTES + 1) },
      }),
    () => new Response(big, { status: 200 }),
  ];
  for (const answer of answers) {
    upstream(answer);
    expect((await t.fetch("/models/ga-chastain-frey.usdz", { method: "GET" })).status).toBe(502);
  }
});

it("sends the length of the bytes it read, not the length the site declared", async () => {
  upstream(() => new Response(BYTES, { status: 200, headers: { "content-length": "999" } }));
  const response = await setup().fetch("/models/ga-chastain-frey.usdz", { method: "GET" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-length")).toBe(String(BYTES.length));
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
});

it("answers 503 without fetching when the site URL is not set", async () => {
  vi.stubEnv("CONVEX_SITE_URL", "");
  const calls = upstream(okFile);
  const response = await setup().fetch("/models/ga-chastain-frey.usdz", { method: "GET" });
  expect(response.status).toBe(503);
  expect(calls).toEqual([]);
});

it("limits model downloads in their own bucket of 60 a minute", async () => {
  upstream(okFile);
  const t = setup();
  for (let i = 0; i < 60; i++)
    expect((await t.fetch("/models/ga-chastain-frey.usdz", { method: "GET" })).status).toBe(200);
  expect((await t.fetch("/models/ga-chastain-frey.usdz", { method: "GET" })).status).toBe(429);
  vi.stubGlobal("fetch", vi.fn());
  expect((await t.fetch("/stats", { method: "GET" })).status).not.toBe(429);
});

it("gives up with 504 when the static site does not answer in time", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ),
    );
    const pending = setup().fetch("/models/ga-chastain-frey.usdz", { method: "GET" });
    await vi.advanceTimersByTimeAsync(MODEL_FETCH_TIMEOUT_MS);
    expect((await pending).status).toBe(504);
  } finally {
    vi.useRealTimers();
  }
});

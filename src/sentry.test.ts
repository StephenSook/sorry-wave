import * as Sentry from "@sentry/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSensitive, initSentry, registerSensitive } from "./sentry";

const SENTENCE = "my plate is ABC1234";
const PLATE = "ABC1234";

/** Starts Sentry with a transport that keeps every envelope body as text. */
function startWithCapture(): string[] {
  const bodies: string[] = [];
  const decoder = new TextDecoder();
  initSentry("https://public@example.invalid/1", {
    tracesSampleRate: 1,
    transport: (options) =>
      Sentry.createTransport(options, async (request) => {
        const body = request.body;
        bodies.push(typeof body === "string" ? body : decoder.decode(body));
        return { statusCode: 200 };
      }),
  });
  return bodies;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  clearSensitive();
  await Sentry.close(2000);
});

describe("initSentry", () => {
  it("does nothing without a DSN", () => {
    vi.stubEnv("VITE_SENTRY_DSN", "");
    expect(initSentry(undefined)).toBe(false);
    expect(initSentry("")).toBe(false);
    expect(Sentry.getClient()).toBeUndefined();
  });

  it("starts with no user fields and no cookies", () => {
    startWithCapture();
    expect(Sentry.getClient()?.getOptions().dataCollection).toEqual({
      userInfo: false,
      cookies: false,
    });
  });

  it("keeps a live transcript out of errors, breadcrumbs and extras", async () => {
    const bodies = startWithCapture();
    registerSensitive(SENTENCE);
    Sentry.addBreadcrumb({ category: "console", message: `heard: ${SENTENCE}` });
    Sentry.setExtra("transcript", SENTENCE);
    Sentry.setExtra("note", `last plate ${PLATE}`);
    Sentry.captureException(new Error(`parse failed for: ${SENTENCE}`));
    await Sentry.flush(2000);

    const all = bodies.join("\n");
    expect(all).toContain("parse failed for");
    expect(all).not.toContain(PLATE);
    expect(all).not.toContain(SENTENCE);
  });

  it("keeps a live transcript out of spans", async () => {
    const bodies = startWithCapture();
    registerSensitive(SENTENCE);
    Sentry.startSpan({ name: `parse ${SENTENCE}`, attributes: { words: SENTENCE } }, () => {});
    await Sentry.flush(2000);

    const all = bodies.join("\n");
    expect(all).toContain("parse");
    expect(all).not.toContain(PLATE);
    expect(all).not.toContain(SENTENCE);
  });

  it("drops a breadcrumb for a streaming socket, whose URL carries a token", async () => {
    const bodies = startWithCapture();
    Sentry.addBreadcrumb({
      category: "websocket",
      data: { url: "wss://streaming.assemblyai.com/v3/ws?token=secret-token-value" },
    });
    Sentry.addBreadcrumb({ category: "navigation", message: "kept breadcrumb" });
    Sentry.captureException(new Error("boom"));
    await Sentry.flush(2000);

    const all = bodies.join("\n");
    expect(all).toContain("kept breadcrumb");
    expect(all).not.toContain("secret-token-value");
    expect(all).not.toContain("wss://");
  });
});

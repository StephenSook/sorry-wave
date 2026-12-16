import * as Sentry from "@sentry/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initSentry } from "./sentry";

const SENTENCE = "my plate is ABC1234";
const PLATE = "ABC1234";

/** Starts Sentry with a transport that keeps every envelope body as text. */
function startWithCapture(): string[] {
  const bodies: string[] = [];
  const decoder = new TextDecoder();
  initSentry("https://public@example.invalid/1", {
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
    Sentry.addBreadcrumb({ category: "console", message: `heard: ${SENTENCE}` });
    Sentry.setExtra("transcript", SENTENCE);
    Sentry.setExtra("note", `last plate ${PLATE}`);
    Sentry.captureException(new Error(`parse failed for: ${SENTENCE}`));
    await Sentry.flush(2000);

    const all = bodies.join("\n");
    expect(all).toContain("Browser error");
    expect(all).not.toContain("parse failed for");
    expect(all).not.toContain(PLATE);
    expect(all).not.toContain(SENTENCE);
  });

  it("keeps a live transcript out of spans", async () => {
    const bodies = startWithCapture();
    Sentry.startSpan({ name: `parse ${SENTENCE}`, attributes: { words: SENTENCE } }, () => {
      Sentry.captureException(new Error(SENTENCE));
    });
    await Sentry.flush(2000);

    const all = bodies.join("\n");
    expect(all).toContain("Browser error");
    expect(all).not.toContain("parse");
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
    expect(all).toContain("Browser error");
    expect(all).not.toContain("kept breadcrumb");
    expect(all).not.toContain("secret-token-value");
    expect(all).not.toContain("wss://");
  });
});

it("sends the error location without unregistered speech, audio, or attachments", async () => {
  const bodies = startWithCapture();
  // Test data. No registration, so this also covers late and partial turns.
  Sentry.addBreadcrumb({ category: "console", message: "spoken-fragment" });
  Sentry.setExtra("payload", { text: "returned-turn", audio: "pcm-samples" });
  Sentry.withScope((scope) => {
    scope.addAttachment({
      filename: "recording.wav",
      data: new TextEncoder().encode("binary-audio"),
    });
    Sentry.captureEvent({
      message: "spoken-message",
      request: { url: "https://example.invalid/?q=spoken-query" },
      exception: {
        values: [
          {
            type: "Error",
            value: "spoken-failure",
            stacktrace: {
              frames: [
                {
                  filename: "https://example.invalid/assets/index-AbCd1234-0.js",
                  lineno: 17,
                  colno: 42,
                  function: "spoken-function",
                },
              ],
            },
          },
        ],
      },
    });
  });
  await Sentry.flush(2000);
  const sent = bodies.join("\n");
  expect(sent).not.toContain('"type":"attachment"');
  expect(sent).toContain("index-AbCd1234-0.js");
  expect(sent).toContain('"lineno":17');
  expect(sent).not.toMatch(/spoken-|returned-turn|pcm-samples|recording\.wav|binary-audio/);
});

it("does not install a session recorder", () => {
  startWithCapture();
  const client = Sentry.getClient();
  expect(client).toBeDefined();
  expect(client?.getIntegrationByName("Replay")).toBeUndefined();
});

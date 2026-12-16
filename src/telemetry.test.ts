import * as Sentry from "@sentry/react";
import { afterEach, expect, it, vi } from "vitest";
import { initSentry } from "./sentry";
import { startSpeech, type Transcriber } from "./speech/stream";

// Test data, including a plate and an arbitrary attribute on both span levels.
const phrase = "I saw plate SW12345";
function capture() {
  const bodies: string[] = [];
  initSentry("https://public@example.invalid/1", {
    transport: (options) =>
      Sentry.createTransport(options, async ({ body }) => {
        bodies.push(typeof body === "string" ? body : new TextDecoder().decode(body));
        return { statusCode: 200 };
      }),
  });
  return async () => {
    await Sentry.flush(2000);
    return bodies.join("\n");
  };
}

afterEach(async () => {
  await Sentry.close(2000);
});

it("scans serialized root and child names, attributes and attachments for planted words", async () => {
  const read = capture();
  const attributes = {
    words: phrase,
    corner: phrase,
    model: phrase,
    outcome: phrase,
    duration_ms: 12,
    unexpected: 42,
  };
  Sentry.withScope((scope) => {
    scope.setTag("speech", phrase);
    scope.addAttachment({ filename: "test.wav", data: phrase });
    Sentry.startSpan({ name: phrase, op: phrase, attributes }, () =>
      Sentry.startSpan({ name: phrase, op: phrase, attributes }, () => undefined),
    );
  });
  const all = await read();
  expect(all).toContain('"type":"transaction"');
  expect(all).not.toMatch(/SW12345|test\.wav|unexpected/);
  const tx = JSON.parse(all.split("\n").find((line) => line.includes('"spans":'))!);
  expect(tx.transaction).toBe("other");
  expect(tx.spans).toHaveLength(1);
  expect(tx.spans[0].description).toBe("other");
  for (const span of [tx.contexts.trace, ...tx.spans]) {
    expect(span.data).toEqual({ duration_ms: 12 });
  }
  expect(Sentry.getClient()?.getOptions().tracePropagationTargets).toEqual([]);
});

it("scans one voice transaction for only reached milestones, once each", async () => {
  const read = capture();
  const handlers = new Map<string, (event: unknown) => void>();
  const transcriber = {
    on: (name: string, fn: (event: unknown) => void) => handlers.set(name, fn),
    connect: async () => ({ id: "test" }),
    close: vi.fn(),
  } as unknown as Transcriber;
  const session = await startSpeech({
    dispatch: vi.fn(),
    keyterms: [phrase],
    mint: async () => ({
      ok: true,
      model: "assemblyai-stt-3-7-realtime",
      token: phrase,
      expiresInSeconds: 60,
      maxSessionSeconds: 180,
    }),
    openMic: async () => ({ sampleRate: 16000, close: vi.fn() }),
    loadSdk: async () => ({
      createTranscriber: () => transcriber,
      createResampler: vi.fn(),
      toPcm16: vi.fn(),
    }),
  });
  expect(session).not.toBeNull();
  for (const end_of_turn of [false, false, true, true])
    handlers.get("turn")!({ transcript: phrase, end_of_turn });
  await session!.stop();
  const all = await read();
  expect(all).toContain('"transaction":"corner.voice"');
  expect(all).not.toContain("SW12345");
  const tx = JSON.parse(all.split("\n").find((line) => line.includes('"spans":'))!);
  expect(tx.spans).toHaveLength(2);
  for (const description of ["stt.first_partial", "stt.end_of_turn"]) {
    expect(tx.spans).toContainEqual(
      expect.objectContaining({
        description,
        parent_span_id: tx.contexts.trace.span_id,
        data: { duration_ms: expect.any(Number) },
      }),
    );
  }
});

it("scans log envelopes for only the mint refusal code, including planted keys and values", async () => {
  const read = capture();
  Sentry.logger.warn("mint_refused", { code: "PAUSED", text: phrase, arbitrary: 42 });
  Sentry.logger.warn("mint_refused", { code: phrase });
  Sentry.logger.error(phrase, { code: "BUSY" });
  await startSpeech({
    dispatch: vi.fn(),
    keyterms: [phrase],
    mint: async () => ({ ok: false, reason: "SPEND_LIMIT", retryAfterMs: 999 }),
    openMic: async () => ({ sampleRate: 16000, close: vi.fn() }),
    loadSdk: async () => ({
      createTranscriber: vi.fn(),
      createResampler: vi.fn(),
      toPcm16: vi.fn(),
    }),
  });
  const all = await read();
  expect(all).toContain('"type":"log"');
  expect(all).not.toMatch(/SW12345|arbitrary|retryAfterMs/);
  const logs = JSON.parse(all.split("\n").find((line) => line.includes('"items":['))!).items;
  expect(logs).toHaveLength(2);
  expect(logs.map((item: { attributes: unknown }) => item.attributes)).toEqual(
    ["PAUSED", "SPEND_LIMIT"].map((value) => ({ code: { type: "string", value } })),
  );
});

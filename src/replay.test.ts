import * as Sentry from "@sentry/react";
import { afterEach, expect, it, vi } from "vitest";
import { initSentry } from "./sentry";

// Test data. Exercise the transport even if this DOM cannot run a recorder.
const words = "test plate SW12345";
const id = "1".repeat(32);
afterEach(async () => {
  await Sentry.close(2000);
});

it("scans a replay envelope for planted DOM attributes, typed words, scope data and URLs", async () => {
  const sent: string[] = [];
  initSentry("https://public@example.invalid/1", {
    transport: (opts) =>
      Sentry.createTransport(opts, async ({ body }) => {
        sent.push(typeof body === "string" ? body : new TextDecoder().decode(body));
        return { statusCode: 200 };
      }),
  });
  const transport = Sentry.getClient()!.getTransport()!;
  const payload =
    JSON.stringify({ segment_id: 0 }) +
    "\n" +
    JSON.stringify([
      { type: 4, timestamp: 100, data: { href: words, width: 400, height: 600 } },
      {
        type: 2,
        timestamp: 101,
        data: {
          node: { type: 2, tagName: "input", attributes: { title: words, value: words }, id: 3 },
        },
      },
      {
        type: 3,
        timestamp: 101,
        data: { source: 0, attributes: [{ id: 3, attributes: { value: words } }] },
      },
      { type: 3, timestamp: 102, data: { source: 5, id: 3, text: words } },
    ]);
  const send = (errors: string[], data = payload) =>
    transport.send([
      { event_id: id, extra: words },
      [
        [
          { type: "replay_event" },
          {
            type: "replay_event",
            replay_id: id,
            event_id: id,
            replay_type: "buffer",
            segment_id: 0,
            urls: [words],
            segment_names: [words],
            trace_ids: [],
            error_ids: errors,
            extra: { words },
          },
        ],
        [{ type: "replay_recording", length: data.length }, data],
      ],
    ]);
  await send([id]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("replay_recording");
  expect(sent[0]).toContain('"source":5');
  expect(sent[0]).not.toContain("SW12345");
  expect(sent[0]).toContain('"attributes":[]');
  await send([]);
  await send([id], "bad recording");
  expect(sent).toHaveLength(1);
});

it("keeps only the recorder ID an error needs to flush the buffer", async () => {
  const send = vi.fn(async () => ({ statusCode: 200 }));
  initSentry("https://public@example.invalid/1", {
    transport: () => ({ send, flush: async () => true }),
  });
  Sentry.withScope((scope) => {
    scope.setTags({ replayId: id, words });
    Sentry.captureException(new Error(words));
  });
  await Sentry.flush(2000);
  const sent = JSON.stringify(send.mock.calls);
  expect(sent).toContain('"replayId":"' + id + '"');
  expect(sent).not.toContain("SW12345");
});

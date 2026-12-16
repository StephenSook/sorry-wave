import * as Sentry from "@sentry/react";
import { ALLOWED } from "./telemetry";

export function install(client: ReturnType<typeof Sentry.getClient>) {
  if (!client || client !== Sentry.getClient()) return;
  client.addIntegration(
    Sentry.replayIntegration({
      maskAllText: true,
      maskAllInputs: true,
      blockAllMedia: true,
      networkDetailAllowUrls: [],
      networkCaptureBodies: false,
      stickySession: false,
      // The transport checks the JSON before sending it.
      useCompression: false,
      // Drop all custom recording events (including console and network).
      beforeAddRecordingEvent: () => null,
    }),
  );
}

type Envelope = Parameters<ReturnType<typeof Sentry.makeFetchTransport>["send"]>[0];

// The recorder bypasses beforeSend and beforeEnvelope. Strip DOM attributes,
// CSS, URLs and scope data. Keep structure, input masks and interaction timing.
// Unknown formats and segments without errors never leave the browser.
export function maskedReplay([, items]: Envelope): Envelope | null {
  const event = items[0]?.[1];
  const raw = items[1]?.[1];
  if (
    items.length !== 2 ||
    items[0]?.[0].type !== "replay_event" ||
    items[1]?.[0].type !== "replay_recording" ||
    typeof raw !== "string" ||
    typeof event !== "object" ||
    !("replay_id" in event)
  )
    return null;
  const { replay_id, segment_id, timestamp, replay_start_timestamp } = event;
  const error_ids = event.error_ids.filter(ALLOWED.attributes.session_id);
  if (
    !error_ids.length ||
    !ALLOWED.attributes.session_id(replay_id) ||
    !Number.isInteger(segment_id)
  )
    return null;
  const split = raw.indexOf("\n");
  if (split < 0) return null;
  const events: unknown = JSON.parse(raw.slice(split + 1));
  if (!Array.isArray(events) || !events.length) return null;
  const frames = JSON.stringify(events, (key, value: unknown) => {
    if (key === "attributes") return Array.isArray(value) ? [] : {};
    if (typeof value !== "string") return value;
    if (key === "tagName") return ALLOWED.elements.includes(value) ? value : "div";
    if (key === "href") return "about:blank";
    return value ? "***" : "";
  });
  const data = JSON.stringify({ segment_id }) + "\n" + frames;
  return [
    { event_id: replay_id },
    [
      [
        { type: "replay_event" },
        {
          type: "replay_event",
          replay_id,
          event_id: replay_id,
          segment_id,
          error_ids,
          timestamp,
          replay_start_timestamp,
          replay_type: "buffer",
          trace_ids: [],
          segment_names: [],
          urls: [],
          sdk: { settings: { infer_ip: "never" } },
        },
      ],
      [{ type: "replay_recording", length: new TextEncoder().encode(data).length }, data],
    ],
  ];
}

import type * as Sentry from "@sentry/react";
import { CORNER_SLUGS } from "./routes/corners";

/** The complete vocabulary of application data allowed out of the browser. */
export const ALLOWED = {
  timings: [
    "corner.voice",
    "stt.first_partial",
    "stt.end_of_turn",
    "parse.movement",
    "convex.save_account",
  ],
  fallback: "other",
  elements:
    "html head body main header footer nav section div span p a button input textarea form label ul li h1 h2".split(
      " ",
    ),
  log: {
    message: "mint_refused",
    codes: ["PAUSED", "DEVICE_LIMIT", "BUSY", "DAILY_LIMIT", "SPEND_LIMIT", "UPSTREAM"],
  },
  feedback: {
    drawing: "The drawing is wrong",
    words: "The words are wrong",
    other: "Something else",
  },
  attributes: {
    duration_ms: (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0,
    session_id: (v: unknown) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v),
    corner: (v: unknown) => CORNER_SLUGS.some((slug) => slug === v),
    model: (v: unknown) => v === "assemblyai-stt-3-7-realtime",
    outcome: (v: unknown) => v === "ok" || v === "error" || v === "cancelled",
  },
} as const;

export type TimingName = (typeof ALLOWED.timings)[number];

export function spanName(value: unknown) {
  return ALLOWED.timings.find((name) => name === value) ?? ALLOWED.fallback;
}

export function attributes(data: Record<string, unknown> = {}) {
  const safe: Record<string, string | number> = {};
  for (const [key, accepts] of Object.entries(ALLOWED.attributes)) {
    const value = data[key];
    if ((typeof value === "string" || typeof value === "number") && accepts(value))
      safe[key] = value;
  }
  return safe;
}

type StaticSpan = Parameters<Parameters<typeof Sentry.withStaticSpan>[0]>[0];

export function cleanSpan(span: StaticSpan): StaticSpan {
  const description = spanName(span.description);
  return {
    description,
    op: description,
    trace_id: span.trace_id,
    span_id: span.span_id,
    parent_span_id: span.parent_span_id,
    start_timestamp: span.start_timestamp,
    timestamp: span.timestamp,
    status: span.status === "ok" ? "ok" : "unknown",
    data: attributes(span.data),
  };
}

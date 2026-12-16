import * as Sentry from "@sentry/react";
import type { CornerSlug } from "../routes/corners";

/**
 * One trace per attempt. An owner that also parses or confirms an account can
 * pass this to startSpeech and finish it after the last step, even after stop.
 * No callback arguments, results or thrown messages become attributes.
 */
export function startVoiceTrace(corner?: CornerSlug) {
  const root = Sentry.startInactiveSpan({
    name: "corner.voice",
    parentSpan: null,
    attributes: { corner },
  });
  const started = performance.now();
  let liveAt: number | undefined;
  let finished = false;
  const seen = new Set<string>();
  return {
    live(model: string) {
      root.setAttribute("model", model);
      liveAt = performance.now();
    },
    turn(final: boolean) {
      const name = final ? "stt.end_of_turn" : "stt.first_partial";
      if (finished || liveAt === undefined || seen.has(name)) return;
      seen.add(name);
      if (final) seen.add("stt.first_partial");
      const ms = performance.now() - liveAt;
      Sentry.startInactiveSpan({
        name,
        parentSpan: root,
        startTime: (performance.timeOrigin + liveAt) / 1000,
        attributes: { duration_ms: ms },
      }).end();
    },
    measure<T>(name: "parse.movement" | "convex.save_account", work: () => T): T {
      if (finished) return work();
      return Sentry.startSpan({ name, parentSpan: root }, work);
    },
    finish() {
      if (finished) return;
      finished = true;
      root.setAttribute("duration_ms", performance.now() - started);
      root.end();
    },
  };
}

import * as Sentry from "@sentry/react";
import type { CornerSlug } from "../routes/corners";

import type { TimingName } from "../telemetry";

type Writer = (sample: { name: TimingName; ms: number }) => void;
let writer: Writer | undefined;

export function setTimingWriter(write: Writer) {
  writer = write;
}

/**
 * Times one step of a telling outside any voice session (reading the movement, saving the
 * account), as a Sentry span and a sample for /proof. The sample is written whether the
 * step returns or throws. Nothing from its result or error becomes an attribute.
 */
export function timeStep<T>(
  name: "parse.movement" | "convex.save_account",
  work: () => T,
  write = writer,
): T {
  const start = performance.now();
  const span = Sentry.startInactiveSpan({ name });
  const done = () => {
    const ms = performance.now() - start;
    span.setAttribute("duration_ms", ms);
    span.end();
    try {
      write?.({ name, ms });
    } catch {
      // Telemetry never changes what the step returned or threw.
    }
  };
  let result: T;
  try {
    result = work();
  } catch (error) {
    done();
    throw error;
  }
  if (result instanceof Promise) return result.finally(done) as T;
  done();
  return result;
}

/**
 * One trace per attempt. An owner that also parses or confirms an account can
 * pass this to startSpeech and finish it after the last step, even after stop.
 * No callback arguments, results or thrown messages become attributes.
 */
export function startVoiceTrace(corner?: CornerSlug, write = writer) {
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
      write?.({ name, ms });
    },
    measure<T>(name: "parse.movement" | "convex.save_account", work: () => T): T {
      if (finished) return work();
      const start = performance.now();
      const span = Sentry.startInactiveSpan({ name, parentSpan: root });
      const done = () => {
        const ms = performance.now() - start;
        span.setAttribute("duration_ms", ms);
        span.end();
        write?.({ name, ms });
      };
      let result: T;
      try {
        result = work();
      } catch (error) {
        done();
        throw error;
      }
      if (result instanceof Promise) return result.finally(done) as T;
      done();
      return result;
    },
    finish() {
      if (finished) return;
      finished = true;
      const ms = performance.now() - started;
      root.setAttribute("duration_ms", ms);
      root.end();
      write?.({ name: "corner.voice", ms });
    },
  };
}

import { useLayoutEffect, useState } from "react";
import type { CornerLexicon } from "../../convex/parse/lexicon";
import { scrubSteps, type Scrubbed } from "../../convex/parse/scrub";

/**
 * How long a slice of the scrub may run before it gives the page back, in milliseconds. A
 * slice ends after the step that passes this, and the slowest step (the first compile of one
 * pattern) took 2.2 ms on a fast laptop, so a slice stays a small part of a frame on a phone.
 */
export const SLICE_MS = 4;

/**
 * Scrubs the words a slice at a time: the first slice at once, each later one in its own
 * task, so the scrub's first compile never holds up a frame. Calls done with what scrub()
 * returns for the same words. Returns a function that stops the slices still to come.
 */
export function scrubInSlices(
  text: string,
  corner: CornerLexicon,
  done: (scrubbed: Scrubbed) => void,
): () => void {
  const steps = scrubSteps(text, { corner });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slice = () => {
    const until = performance.now() + SLICE_MS;
    for (;;) {
      const step = steps.next();
      if (step.done) {
        done(step.value);
        return;
      }
      if (performance.now() >= until) break;
    }
    timer = setTimeout(slice, 0);
  };
  slice();
  return () => clearTimeout(timer);
}

interface Done {
  heard: string;
  corner: CornerLexicon;
  scrubbed: Scrubbed;
}

/**
 * The scrub of the words, worked out in slices (scrubInSlices), or null until it is done.
 * The first slice runs before the browser paints, so when the scrub's patterns are already
 * compiled (warmScrub) the words show in the first frame.
 */
export function useSlicedScrub(heard: string, corner: CornerLexicon): Scrubbed | null {
  const [done, setDone] = useState<Done | null>(null);
  useLayoutEffect(
    () => scrubInSlices(heard, corner, (scrubbed) => setDone({ heard, corner, scrubbed })),
    [heard, corner],
  );
  return done !== null && done.heard === heard && done.corner === corner ? done.scrubbed : null;
}

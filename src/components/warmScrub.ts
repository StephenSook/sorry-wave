import type { CornerLexicon } from "../../convex/parse/lexicon";
import { scrubSteps } from "../../convex/parse/scrub";
import { SCRUB_WARM_MARK } from "../motion/probe";
import { SLICE_MS } from "./slicedScrub";

/** A telling that runs every kind of rule in the scrub. Made up; it is never shown or sent. */
const WARM_SAMPLE = "On Monday at 7:30 pm Ana Lee in KJH 4821 called 555-0142 and turned left.";

/**
 * The idle time a warm-up step needs, in ms. A step compiles one pattern (2.2 ms at most on a
 * fast laptop, about four times that on a slow phone), so it runs only when the browser says
 * at least this much idle time is left before the next frame.
 */
export const WARM_STEP_MS = 8;

/** Without idle callbacks (Safari), the wait between slices, in ms. */
const NO_IDLE_WAIT_MS = 50;

/**
 * Idle slots in a row too short for a step, after which one step runs anyway: a page whose
 * idle time never reaches WARM_STEP_MS still warms, a step at a time.
 */
export const MAX_SHORT_SLOTS = 10;

/**
 * The scrub's patterns are compiled over their first two runs: about 30 and 20 ms in all on a
 * fast laptop, more on a phone, then about 0.1 ms. This runs those two scrubs of a made-up
 * sample while the page is idle, one pattern per step (scrubSteps), so the scrub that opens
 * the consent sheet is quick. If the sheet opens first, it scrubs in slices itself. Sets the
 * mark SCRUB_WARM_MARK when both runs are done. Returns a cancel.
 */
export function warmScrub(corner: CornerLexicon): () => void {
  let runs = 0;
  let steps = scrubSteps(WARM_SAMPLE, { corner });
  // One step of the warm-up; false once both runs are done.
  const step = (): boolean => {
    if (!steps.next().done) return true;
    runs++;
    if (runs === 2) {
      performance.mark(SCRUB_WARM_MARK);
      return false;
    }
    steps = scrubSteps(WARM_SAMPLE, { corner });
    return true;
  };

  let cancel = () => {};
  let short = 0;
  const later = () => {
    if (typeof window.requestIdleCallback !== "function") {
      const id = window.setTimeout(() => {
        // At least one step per slice, so a clock that jumps cannot stall the warm-up.
        const until = performance.now() + SLICE_MS;
        do if (!step()) return;
        while (performance.now() < until);
        later();
      }, NO_IDLE_WAIT_MS);
      cancel = () => window.clearTimeout(id);
      return;
    }
    const id = window.requestIdleCallback((deadline) => {
      let ran = false;
      while (deadline.timeRemaining() >= WARM_STEP_MS) {
        ran = true;
        if (!step()) return;
      }
      if (ran) short = 0;
      else if (++short >= MAX_SHORT_SLOTS) {
        short = 0;
        if (!step()) return;
      }
      later();
    });
    cancel = () => window.cancelIdleCallback(id);
  };
  later();
  return () => cancel();
}

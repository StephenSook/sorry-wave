import type { CornerLexicon } from "../../convex/parse/lexicon";
import { scrub } from "../../convex/parse/scrub";
import { SCRUB_WARM_MARK } from "../motion/probe";

/** A telling that runs every kind of rule in the scrub. Made up; it is never shown or sent. */
const WARM_SAMPLE = "On Monday at 7:30 pm Ana Lee in KJH 4821 called 555-0142 and turned left.";

/**
 * The idle time a warm-up run needs, in ms. The browser offers up to 50 ms only when no frame
 * is due, so a page that is animating never gets this long and the warm-up waits.
 */
export const WARM_IDLE_MS = 40;

/**
 * The scrub's patterns are compiled over its first two runs: about 20 ms each on a fast
 * laptop, more on a phone, then about 0.1 ms. Run those two while the page is idle and not
 * animating, one per idle slot, so the run that opens the consent sheet does not stall a
 * frame. If the sheet opens first, its run pays the cost as before. Returns a cancel.
 */
export function warmScrub(corner: CornerLexicon): () => void {
  let cancel = () => {};
  const whenIdle = (run: () => void) => {
    if (typeof window.requestIdleCallback !== "function") {
      const id = window.setTimeout(run, 500);
      cancel = () => window.clearTimeout(id);
      return;
    }
    const id = window.requestIdleCallback((deadline) => {
      if (deadline.timeRemaining() < WARM_IDLE_MS) whenIdle(run);
      else run();
    });
    cancel = () => window.cancelIdleCallback(id);
  };
  whenIdle(() => {
    scrub(WARM_SAMPLE, { corner });
    whenIdle(() => {
      scrub(WARM_SAMPLE, { corner });
      performance.mark(SCRUB_WARM_MARK);
    });
  });
  return () => cancel();
}

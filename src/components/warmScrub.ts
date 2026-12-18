import type { CornerLexicon } from "../../convex/parse/lexicon";
import { scrub } from "../../convex/parse/scrub";

/** A telling that runs every kind of rule in the scrub. Made up; it is never shown or sent. */
const WARM_SAMPLE = "On Monday at 7:30 pm Ana Lee in KJH 4821 called 555-0142 and turned left.";

/**
 * The scrub's patterns are compiled over its first two runs: about 20 ms each on a fast
 * laptop, more on a phone, then about 0.1 ms. Run those two while the page is idle, one per
 * idle slot, so the run that opens this sheet does not stall a frame. Returns a cancel.
 */
export function warmScrub(corner: CornerLexicon): () => void {
  const later = (run: () => void): (() => void) => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 500);
    return () => window.clearTimeout(id);
  };
  let cancel = later(() => {
    scrub(WARM_SAMPLE, { corner });
    cancel = later(() => scrub(WARM_SAMPLE, { corner }));
  });
  return () => cancel();
}

import { useEffect, useRef, useState } from "react";
import type { ArrowLandDetail, ArrowTakenBackDetail } from "../corner/useLandSignal";
import type { CornerSlug } from "../routes/corners";

/** Whether this browser can draw the years view (WebGL2). */
export function yearsSupported() {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

/** The movement of the arrow that last landed on this corner, for the years view to select. */
export interface YearsLand {
  key: string;
  /** Counts lands on this page, so each is a new selection even after one is cleared. */
  id: number;
  /** The landed arrow, so only its own take-back lets it go. */
  arrow?: string;
}

/**
 * Follows the arrows that land on, and are taken back from, this corner. It runs while the
 * drawing shows, so the years view opens on the last land whenever the person switches to it.
 */
export function useYearsLand(corner: CornerSlug): YearsLand | undefined {
  const [land, setLand] = useState<YearsLand>();
  const lands = useRef(0);
  useEffect(() => {
    // The drawing publishes the settled movement, never story text.
    function landed(event: Event) {
      const detail = (event as CustomEvent<Partial<ArrowLandDetail>>).detail;
      if (detail?.slug !== corner || !detail.movementKey) return;
      lands.current += 1;
      setLand({ key: detail.movementKey, id: lands.current, arrow: detail.id });
    }
    // A taken-back arrow is no longer selected, so the view stops counting its matches.
    function takenBack(event: Event) {
      const detail = (event as CustomEvent<Partial<ArrowTakenBackDetail>>).detail;
      if (detail?.slug !== corner || !detail.id) return;
      setLand((last) => (last?.arrow === detail.id ? undefined : last));
    }
    window.addEventListener("bb:arrow-land", landed);
    window.addEventListener("bb:arrow-taken-back", takenBack);
    return () => {
      window.removeEventListener("bb:arrow-land", landed);
      window.removeEventListener("bb:arrow-taken-back", takenBack);
    };
  }, [corner]);
  return land;
}

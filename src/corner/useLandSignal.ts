import { useLayoutEffect } from "react";
import { markLand } from "../motion/probe";

/** The event a landed arrow sends, for any view on the page that listens. */
export const ARROW_LAND_EVENT = "bb:arrow-land";

export interface ArrowLandDetail {
  slug: string;
  movementKey: string;
}

/**
 * Marks each new land for the latency probe (bb:arrow-land) and sends ARROW_LAND_EVENT with
 * the corner and the movement key. `id` names the land: a new id is a new land.
 */
export function useLandSignal(slug: string, id: string | null, movementKey: string | null): void {
  useLayoutEffect(() => {
    if (id === null || movementKey === null) return;
    markLand();
    const detail: ArrowLandDetail = { slug, movementKey };
    window.dispatchEvent(new CustomEvent(ARROW_LAND_EVENT, { detail }));
  }, [slug, id, movementKey]);
}

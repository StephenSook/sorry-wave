import { useLayoutEffect } from "react";
import { markLand } from "../motion/probe";

/** The event a landed arrow sends, for any view on the page that listens. */
export const ARROW_LAND_EVENT = "bb:arrow-land";

/** The event a taken-back arrow sends, so a view that selected it can let it go. */
export const ARROW_TAKEN_BACK_EVENT = "bb:arrow-taken-back";

export interface ArrowLandDetail {
  slug: string;
  movementKey: string;
  /** The landed arrow, so a later take-back names the same one. */
  id: string;
}

export interface ArrowTakenBackDetail {
  slug: string;
  id: string;
}

/**
 * Marks each new land for the latency probe (bb:arrow-land) and sends ARROW_LAND_EVENT with
 * the corner, the movement key and `id`, which names the land: a new id is a new land.
 */
export function useLandSignal(slug: string, id: string | null, movementKey: string | null): void {
  useLayoutEffect(() => {
    if (id === null || movementKey === null) return;
    markLand();
    const detail: ArrowLandDetail = { slug, movementKey, id };
    window.dispatchEvent(new CustomEvent(ARROW_LAND_EVENT, { detail }));
  }, [slug, id, movementKey]);
}

/** Says the arrow that landed with this id at this corner was taken back. */
export function signalTakenBack(slug: string, id: string): void {
  const detail: ArrowTakenBackDetail = { slug, id };
  window.dispatchEvent(new CustomEvent(ARROW_TAKEN_BACK_EVENT, { detail }));
}

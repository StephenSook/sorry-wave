import { useEffect, useSyncExternalStore } from "react";
import { readPref, subscribePrefs, writePref } from "./pref";

export type MotionMode = "reduce" | "full";

const KEY = "sw:motion";
const QUERY = "(prefers-reduced-motion: reduce)";

function systemQuery(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null;
}

/** The reader's own choice when they made one, else the system setting. */
export function motionMode(): MotionMode {
  const chosen = readPref(KEY);
  if (chosen === "reduce" || chosen === "full") return chosen;
  return systemQuery()?.matches ? "reduce" : "full";
}

export function setMotion(mode: MotionMode) {
  writePref(KEY, mode);
}

/** Calls back when the choice or the system setting changes. */
export function onMotionChange(listener: () => void): () => void {
  const stopPrefs = subscribePrefs(listener);
  const query = systemQuery();
  query?.addEventListener?.("change", listener);
  return () => {
    stopPrefs();
    query?.removeEventListener?.("change", listener);
  };
}

/**
 * The motion mode, kept on <html data-motion> so CSS and animation code that
 * lives outside React can read the same answer.
 */
export function useMotion(): [MotionMode, (mode: MotionMode) => void] {
  const mode = useSyncExternalStore(onMotionChange, motionMode);
  useEffect(() => {
    document.documentElement.dataset.motion = mode;
  }, [mode]);
  return [mode, setMotion];
}

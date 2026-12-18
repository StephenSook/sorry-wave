import { useLayoutEffect, useSyncExternalStore } from "react";
import { isCornerSlug, type CornerSlug } from "./corners";
import { getLocation, navigate } from "./history";

/** The corner of the judge room that About and home link to. */
export const JUDGE_ROOM_CORNER: CornerSlug = "chi-halsted-roosevelt";

// A tab can enter at any page. Once it visits a corner, keep its return link too.
const KEY = "sw:judge";
const listeners = new Set<() => void>();
let unsaved: string | null | undefined;

function saved() {
  if (unsaved !== undefined) return unsaved;
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function remember(value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, value);
    unsaved = undefined;
  } catch {
    // The current visit still works when the browser blocks storage.
    unsaved = value;
  }
}

function active() {
  return new URLSearchParams(window.location.search).has("judge") || saved() !== null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * True while the tab is in the judge room. Links built with judgePath read the mode when they
 * render, so the app's shell calls this to render them again when the mode changes.
 */
export function useJudgeMode(): boolean {
  return useSyncExternalStore(subscribe, active);
}

export function useJudgeRoom(corner: CornerSlug | null) {
  const judge = useSyncExternalStore(subscribe, active);
  const previous = saved();
  useLayoutEffect(() => {
    if (judge && (previous === null || (corner && corner !== previous))) remember(corner ?? "");
  }, [judge, corner, previous]);
  return { judge, lastCorner: previous && isCornerSlug(previous) ? previous : null };
}

/** Paths are built without queries. Put the flag before any section anchor. */
export function judgePath(path: string) {
  return active() ? path.replace(/#|$/, "?judge$&") : path;
}

/** The judge room's corner, with the flag that opens the room whatever mode the tab is in. */
export function judgeRoomPath() {
  const path = judgePath(`/c/${JUDGE_ROOM_CORNER}`);
  return path.endsWith("?judge") ? path : `${path}?judge`;
}

export function leaveJudgeRoom() {
  remember(null);
  const params = new URLSearchParams(window.location.search);
  if (params.has("judge")) {
    params.delete("judge");
    const path = getLocation().split(/[?#]/)[0];
    navigate(path + (params.size ? "?" + params : "") + window.location.hash, { replace: true });
  }
  // On a plain URL the address stays the same, so the router alone cannot notify the page.
  for (const listener of listeners) listener();
}

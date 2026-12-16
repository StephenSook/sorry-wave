import { TURN } from "../kernel/api";
import { splitMovementKey } from "../kernel/movements";
import type { CornerSlug } from "../routes/corners";
import { getLocation, href } from "../routes/history";
import { paths } from "../routes/match";

type Legs = readonly { legId: string }[];

function validMovement(key: string | null, legs: Legs) {
  if (!key) return null;
  const parts = splitMovementKey(key);
  if (!parts || !Object.hasOwn(TURN, parts.maneuver)) return null;
  return legs.some((leg) => leg.legId === parts.legId) ? key : null;
}

export function parseMovement(search: string, legs: Legs): string | null {
  const moves = new URLSearchParams(search).getAll("move");
  return moves.length === 1 ? validMovement(moves[0], legs) : null;
}

function append(path: string, param: string) {
  return path + (path.includes("?") ? "&" : "?") + param;
}

/** Start from the router's corner and judge flag. Never copy arbitrary query or hash data. */
export function cornerPath(corner: CornerSlug, legs: Legs, key: string | null): string {
  const path = paths.corner(corner);
  const move = validMovement(key, legs);
  return move ? append(path, new URLSearchParams({ move }).toString()) : path;
}

/** Keep focus and scroll on the current control. The intro switch stays local to this tab. */
export function replaceMovement(path: string) {
  const local = new URLSearchParams(window.location.search).has("nointro")
    ? append(path, "nointro")
    : path;
  if (local !== getLocation()) window.history.replaceState(window.history.state, "", href(local));
}

import { isCornerSlug, type CornerSlug } from "./corners";

export type Route =
  | { name: "home" }
  | { name: "corner"; corner: CornerSlug }
  | { name: "room"; corner: CornerSlug; room: string }
  | { name: "stories"; corner: CornerSlug }
  | { name: "proof" }
  | { name: "about" }
  | { name: "not-found" };

const NOT_FOUND: Route = { name: "not-found" };
const ROOM = /^[A-Za-z0-9_-]{1,64}$/;

/** Turns a path (no query, no hash) into a route. Anything unknown is the 404. */
export function matchRoute(pathname: string): Route {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const [first, corner, third, room, ...rest] = path.split("/").slice(1);

  if (corner === undefined) {
    if (first === "") return { name: "home" };
    if (first === "proof") return { name: "proof" };
    if (first === "about") return { name: "about" };
    return NOT_FOUND;
  }
  if (first !== "c" || !isCornerSlug(corner) || rest.length > 0) return NOT_FOUND;
  if (third === undefined) return { name: "corner", corner };
  if (third === "stories" && room === undefined) return { name: "stories", corner };
  if (third === "r" && room !== undefined && ROOM.test(room)) {
    return { name: "room", corner, room };
  }
  return NOT_FOUND;
}

/** The corner a route belongs to, when it has one. */
export function routeCorner(route: Route): CornerSlug | null {
  return "corner" in route ? route.corner : null;
}

export const paths = {
  home: () => "/",
  corner: (corner: CornerSlug) => `/c/${corner}`,
  room: (corner: CornerSlug, room: string) => `/c/${corner}/r/${room}`,
  stories: (corner: CornerSlug) => `/c/${corner}/stories`,
  proof: () => "/proof",
  about: () => "/about",
  judges: () => "/about#judges",
};

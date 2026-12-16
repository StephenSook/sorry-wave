import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { getLocation, settle, startRouter, subscribe } from "./history";
import { matchRoute, type Route } from "./match";
import { routeTitle } from "./title";

/**
 * The route for the current address. Use it once, at the top of the app: it
 * also starts the router, names the page in the browser title, and settles
 * scroll and focus after each move.
 */
export function useRoute(): Route {
  // Declared first so the router is listening, and knows about a deep link's
  // anchor, before the first settle below.
  useLayoutEffect(() => startRouter(), []);

  const location = useSyncExternalStore(subscribe, getLocation);
  const route = useMemo(() => {
    const end = location.search(/[?#]/);
    return matchRoute(end === -1 ? location : location.slice(0, end));
  }, [location]);

  // React runs layout effects in the order they are declared, so the title
  // effect comes before the one that moves focus: a screen reader that follows
  // focus to the new page finds the new title already there. It runs on a
  // first load, on a link and on Back alike.
  useLayoutEffect(() => {
    document.title = routeTitle(route);
  }, [route]);

  useLayoutEffect(() => {
    settle();
  }, [location]);

  return route;
}

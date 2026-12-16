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
  useLayoutEffect(() => {
    settle();
  }, [location]);

  const route = useMemo(() => {
    const end = location.search(/[?#]/);
    return matchRoute(end === -1 ? location : location.slice(0, end));
  }, [location]);

  // A layout effect, so the title is right before a screen reader hears the
  // new heading. It runs on a first load, on a link and on Back alike.
  useLayoutEffect(() => {
    document.title = routeTitle(route);
  }, [route]);

  return route;
}

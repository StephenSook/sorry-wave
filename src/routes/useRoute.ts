import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { getLocation, settle, startRouter, subscribe } from "./history";
import { matchRoute, type Route } from "./match";

/**
 * The route for the current address. Use it once, at the top of the app: it
 * also starts the router and settles scroll and focus after each move.
 */
export function useRoute(): Route {
  // Declared first so the router is listening, and knows about a deep link's
  // anchor, before the first settle below.
  useLayoutEffect(() => startRouter(), []);

  const location = useSyncExternalStore(subscribe, getLocation);
  useLayoutEffect(() => {
    settle();
  }, [location]);

  return useMemo(() => {
    const end = location.search(/[?#]/);
    return matchRoute(end === -1 ? location : location.slice(0, end));
  }, [location]);
}

import { cornerName } from "./corners";
import type { Route } from "./match";

const SITE = "Sorry Wave";

/** The words that name a page, before the site name. Null on the home page. */
function pageName(route: Route): string | null {
  switch (route.name) {
    case "home":
      return null;
    case "corner":
      return cornerName(route.corner);
    case "stories":
      return `Stories: ${cornerName(route.corner)}`;
    case "room":
      return `Room: ${cornerName(route.corner)}`;
    case "proof":
      return "Proof";
    case "about":
      return "About";
    case "privacy":
      return "Privacy";
    case "support":
      return "Support";
    case "not-found":
      return "Page not found";
  }
}

/**
 * The browser title for a route. Every page gets its own, so a tab, a history
 * entry and a screen reader all say where the reader is.
 */
export function routeTitle(route: Route): string {
  const page = pageName(route);
  return page === null ? SITE : `${page} | ${SITE}`;
}

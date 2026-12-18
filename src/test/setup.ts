import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetUnsavedPrefs } from "../prefs/pref";

// convex-helpers' cached useQuery (src/corner/usePile.ts) needs ConvexQueryCacheProvider and a
// real client. In unit tests it reads through convex/react's useQuery instead, which each test
// mocks or provides, so a component reads the pile the way it reads every other query.
// e2e/pile-cache.spec.ts checks the cache itself, in the production build.
vi.mock("convex-helpers/react/cache", async () => {
  const react = await import("convex/react");
  const useQuery = react.useQuery as (...args: unknown[]) => unknown;
  return {
    useQuery: (...args: unknown[]) => useQuery(...args),
    ConvexQueryCacheProvider: ({ children }: { children: unknown }) => children,
  };
});

// jsdom has no layout: every element reports an empty box at the corner of
// the window. Give each one a small box inside the window instead, so code
// that asks "is this on screen" gets yes unless a test places the element.
Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);

beforeEach(() => {
  // jsdom has no layout, so scrolling is a spy the router tests can read.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetUnsavedPrefs();
  delete document.documentElement.dataset.motion;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

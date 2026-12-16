import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetUnsavedPrefs } from "../prefs/pref";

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

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetUnsavedPrefs } from "../prefs/pref";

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

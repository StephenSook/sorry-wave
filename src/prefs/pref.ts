// Small saved choices (sound, motion). Kept in localStorage; when storage
// refuses a write, the choice still holds for this visit.

const listeners = new Set<() => void>();
const unsaved = new Map<string, string>();

export function readPref(key: string): string | null {
  const held = unsaved.get(key);
  if (held !== undefined) return held;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  for (const listener of [...listeners]) listener();
}

/** Calls back when a choice changes, here or in another tab. */
export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** For tests: forget choices that were never saved. */
export function resetUnsavedPrefs() {
  unsaved.clear();
}

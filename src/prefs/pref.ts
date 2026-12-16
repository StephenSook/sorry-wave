// Small saved choices (sound, motion). Kept in localStorage; when storage
// refuses a write, the choice still holds for this visit, until another tab
// saves a newer one.

const listeners = new Set<() => void>();
const unsaved = new Map<string, string>();
let watching = false;

function emit() {
  for (const listener of [...listeners]) listener();
}

/** localStorage, or null where the browser refuses access to it. */
function savedChoices(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Another tab changed storage. Its change is newer than a choice this tab
 * could not save, so the unsaved copy gives way: one key, or every key when
 * storage was cleared (the event then has no key).
 */
function onStorage(event: StorageEvent) {
  if (event.storageArea && event.storageArea !== savedChoices()) return;
  if (event.key === null) unsaved.clear();
  else unsaved.delete(event.key);
  emit();
}

/** Listens for other tabs, once. Needed as soon as there is a reader or an unsaved choice. */
function watchOtherTabs() {
  if (watching) return;
  watching = true;
  window.addEventListener("storage", onStorage);
}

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
    watchOtherTabs();
  }
  emit();
}

/** Calls back when a choice changes, here or in another tab. */
export function subscribePrefs(listener: () => void): () => void {
  watchOtherTabs();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests: forget choices that were never saved. */
export function resetUnsavedPrefs() {
  unsaved.clear();
}

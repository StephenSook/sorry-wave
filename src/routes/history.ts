// A small router on the History API: no dependency, no data loading.
// It keeps one fact (the address), takes clicks on in-app links, and looks
// after scroll and focus when the page changes.

type ScrollIntent =
  { kind: "top" } | { kind: "restore"; y: number } | { kind: "anchor"; id: string };

/**
 * The control that had focus when the reader left a history entry: the element
 * itself, and enough to find it again if the page is drawn again. The element
 * is held weakly, so a page that is gone can be freed.
 */
interface FocusMark {
  element: WeakRef<HTMLElement>;
  id: string;
  href: string | null;
  nth: number;
}

const BASE = import.meta.env.BASE_URL.replace(/\/+$/, "");
const SCROLL_PREFIX = "sw:scroll:";

const listeners = new Set<() => void>();
const positions = new Map<string, number>();
const focusMarks = new Map<string, FocusMark>();
let intent: ScrollIntent | null = null;
let moveFocus = false;
let returnTo: FocusMark | null = null;
/**
 * What the last move could not finish because its page was not drawn yet: the anchor it names,
 * and the heading it focused, which a page that loads later replaces with its own.
 */
interface Late {
  id: string | null;
  focus: boolean;
  /** The element settle() focused, to tell when it left the page. */
  focused: Element | null;
  /** Where settle() left the window, to tell when the reader scrolled. */
  y: number;
}
let late: Late | null = null;
/**
 * Anything the reader does ends the wait: the page is theirs from then on. Focus landing anywhere
 * counts too (a screen reader can move it with no key event), except where the router puts it.
 */
const READER_INPUT = ["pointerdown", "keydown", "wheel", "touchstart", "focusin"] as const;
let focusing = false;
let entryKey = "";
let entryCount = 0;

/** The address a link should carry for an in-app path. */
export function href(path: string): string {
  return BASE + path;
}

/** The in-app path for a browser pathname, or null when it is outside this app. */
function appPath(pathname: string): string | null {
  if (!BASE) return pathname;
  if (pathname === BASE) return "/";
  return pathname.startsWith(`${BASE}/`) ? pathname.slice(BASE.length) : null;
}

/** Path, query and hash of the current page, as one string that is stable between changes. */
export function getLocation(): string {
  const { pathname, search, hash } = window.location;
  return (appPath(pathname) ?? pathname) + search + hash;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit() {
  for (const listener of [...listeners]) listener();
}

function newKey(): string {
  entryCount += 1;
  return `${Date.now().toString(36)}-${entryCount}`;
}

function savePosition() {
  if (!entryKey) return;
  const y = Math.round(window.scrollY);
  positions.set(entryKey, y);
  try {
    window.sessionStorage.setItem(SCROLL_PREFIX + entryKey, String(y));
  } catch {
    // Storage can be full or switched off. The in-memory copy still serves this visit.
  }
}

function savedPosition(key: string): number | null {
  const held = positions.get(key);
  if (held !== undefined) return held;
  try {
    const stored = window.sessionStorage.getItem(SCROLL_PREFIX + key);
    if (stored === null) return null;
    const y = Number(stored);
    return Number.isFinite(y) ? y : null;
  } catch {
    return null;
  }
}

/** Every link in the page that carries exactly this href, in document order. */
function linksTo(target: string): HTMLAnchorElement[] {
  return [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(
    (a) => a.getAttribute("href") === target,
  );
}

/** Remembers which control the reader was on, for the entry they are leaving. */
function saveFocus(from: Element | null) {
  if (!entryKey) return;
  if (!(from instanceof HTMLElement) || from === document.body || !from.isConnected) {
    focusMarks.delete(entryKey);
    return;
  }
  let target: string | null = null;
  let nth = 0;
  if (from instanceof HTMLAnchorElement) {
    target = from.getAttribute("href");
    if (target !== null) nth = linksTo(target).indexOf(from);
  }
  focusMarks.set(entryKey, { element: new WeakRef(from), id: from.id, href: target, nth });
}

/** The control a mark points at, if it is still in the page. */
function markedControl(mark: FocusMark): HTMLElement | null {
  const element = mark.element.deref();
  if (element?.isConnected) return element;
  if (mark.id) {
    const sameId = document.getElementById(mark.id);
    if (sameId) return sameId;
  }
  if (mark.href !== null) return linksTo(mark.href)[mark.nth] ?? null;
  return null;
}

function anchorIntent(hash: string): ScrollIntent {
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // A hash that is not valid percent-encoding is used as written.
  }
  return { kind: "anchor", id };
}

/**
 * Goes to an in-app path. Call settle() after the new page has rendered.
 * `from` is the control that started the move. Without it, the control that
 * has focus is used. Back returns focus there.
 */
export function navigate(to: string, options: { replace?: boolean; from?: Element | null } = {}) {
  const hashAt = to.indexOf("#");
  const hash = hashAt === -1 ? "" : to.slice(hashAt);
  intent = hash.length > 1 ? anchorIntent(hash) : { kind: "top" };
  moveFocus = true;
  returnTo = null;
  // What the last page left unfinished is not this page's to finish.
  setLate(null);

  if (to === getLocation()) {
    // Already here: no new history entry, but still go to the top or the anchor.
    settle();
    return;
  }
  if (options.replace) {
    window.history.replaceState({ key: entryKey }, "", href(to));
  } else {
    savePosition();
    saveFocus(options.from ?? document.activeElement);
    entryKey = newKey();
    window.history.pushState({ key: entryKey }, "", href(to));
  }
  emit();
}

/** Focuses an element without scrolling to it. Says whether the focus landed. */
function focusWithoutScroll(target: Element | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  // A heading or a section needs a tabindex to take focus. A link or a button
  // does not, and must keep its place in the Tab order.
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  focusing = true;
  try {
    target.focus({ preventScroll: true });
  } finally {
    focusing = false;
  }
  return document.activeElement === target;
}

/** Whether any part of an element is inside the window. A zero-size box is never on screen. */
function onScreen(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  return (
    box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth
  );
}

/**
 * Applies the scroll and focus the last move asked for. Does nothing when there
 * was no move, so it is safe to call after every render.
 *
 * A new move goes to the top and puts focus on the page heading.
 *
 * Back and Forward put the page where the reader left it, so focus may only
 * go to something on screen: a focus the reader cannot see makes the next Tab
 * jump the page. The first of these that is on screen takes it: the control
 * the reader left from, the page heading, the main region. The main region is
 * the content the reader is looking at, and it takes focus off whatever page
 * they came from. If none is on screen, focus stays where it is.
 */
export function settle() {
  const pending = intent;
  const focus = moveFocus;
  const mark = returnTo;
  intent = null;
  moveFocus = false;
  returnTo = null;
  if (!pending) return;
  setLate(null);

  if (pending.kind === "anchor") {
    const target = pending.id ? document.getElementById(pending.id) : null;
    if (target) {
      target.scrollIntoView?.();
      if (focus) focusWithoutScroll(target);
      return;
    }
  }
  window.scrollTo(0, pending.kind === "restore" ? pending.y : 0);
  const missing = pending.kind === "anchor" ? pending.id || null : null;
  if (!focus) {
    if (missing) setLate({ id: missing, focus, focused: null, y: window.scrollY });
    return;
  }
  const heading = document.querySelector("[data-page-title]");
  if (pending.kind !== "restore") {
    focusWithoutScroll(heading);
    setLate({ id: missing, focus, focused: heading, y: window.scrollY });
    return;
  }
  const choices = [mark ? markedControl(mark) : null, heading, document.querySelector("main")];
  for (const choice of choices) {
    if (choice && onScreen(choice) && focusWithoutScroll(choice)) {
      // A page that loads as its own chunk replaces the heading it showed while it loaded.
      if (choice === heading) setLate({ id: null, focus, focused: heading, y: window.scrollY });
      return;
    }
  }
}

/**
 * Finishes a move whose page was drawn after settle(): a page that loads as its own chunk, or
 * one whose sections wait for data. Call it each time such a page has drawn more. It goes to
 * the anchor once that exists, and puts focus back on the page heading when the one settle()
 * focused was replaced. Once the reader has scrolled or moved focus, it leaves both alone.
 */
export function settleLate() {
  const pending = late;
  if (!pending) return;
  // The reader scrolled, or focus is on something the move did not put it on.
  const active = document.activeElement;
  const moved =
    window.scrollY !== pending.y ||
    (active !== null && active !== document.body && active !== pending.focused);
  if (moved) {
    setLate(null);
    return;
  }
  if (pending.id) {
    const target = document.getElementById(pending.id);
    if (target) {
      setLate(null);
      target.scrollIntoView?.();
      if (pending.focus) focusWithoutScroll(target);
      return;
    }
  }
  // The heading settle() focused is gone, and with it the focus: give it to the new heading.
  if (
    pending.focused?.isConnected === false &&
    focusWithoutScroll(document.querySelector("[data-page-title]"))
  )
    pending.focused = document.activeElement;
  // Still waiting for the anchor's section; the heading needs no more waiting.
  if (!pending.id) setLate(null);
}

function setLate(next: Late | null) {
  const options = { capture: true, passive: true };
  if (!late && next)
    for (const type of READER_INPUT) window.addEventListener(type, forgetLate, options);
  if (late && !next)
    for (const type of READER_INPUT) window.removeEventListener(type, forgetLate, options);
  late = next;
}

function forgetLate() {
  if (!focusing) setLate(null);
}

function onPopState(event: PopStateEvent) {
  savePosition();
  saveFocus(document.activeElement);
  const state = event.state as { key?: unknown } | null;
  entryKey = typeof state?.key === "string" ? state.key : "";
  const saved = entryKey ? savedPosition(entryKey) : null;
  const { hash } = window.location;
  intent =
    saved === null && hash.length > 1 ? anchorIntent(hash) : { kind: "restore", y: saved ?? 0 };
  moveFocus = true;
  returnTo = focusMarks.get(entryKey) ?? null;
  setLate(null);
  emit();
}

function onClick(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!(event.target instanceof Element)) return;
  const anchor = event.target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  if (anchor.target && anchor.target !== "_self") return;
  if (anchor.hasAttribute("download") || anchor.relList.contains("external")) return;

  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return;
  const path = appPath(url.pathname);
  if (path === null) return;
  // The server answers /api and anything that looks like a file.
  if (path === "/api" || path.startsWith("/api/")) return;
  if (path.slice(path.lastIndexOf("/") + 1).includes(".")) return;

  event.preventDefault();
  navigate(path + url.search + url.hash, { from: anchor });
}

/** Starts listening. Returns a function that stops. */
export function startRouter(): () => void {
  if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";

  const state = window.history.state as { key?: unknown } | null;
  if (typeof state?.key === "string") {
    entryKey = state.key;
  } else {
    entryKey = newKey();
    window.history.replaceState({ ...state, key: entryKey }, "");
  }
  // On load the browser no longer scrolls for us: put a reloaded page back, or
  // go to the anchor a deep link names.
  const saved = savedPosition(entryKey);
  const { hash } = window.location;
  if (saved !== null) intent = { kind: "restore", y: saved };
  else if (hash.length > 1) intent = anchorIntent(hash);
  else intent = null;
  moveFocus = false;
  returnTo = null;
  setLate(null);

  document.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("pagehide", savePosition);
  return () => {
    setLate(null);
    document.removeEventListener("click", onClick);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("pagehide", savePosition);
  };
}

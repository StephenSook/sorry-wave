import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocation, navigate, settle, settleLate, startRouter, subscribe } from "./history";

let stop: () => void;
let prevented: boolean | null;

/** Records whether the router took the click, then stops jsdom from trying to load a page. */
function afterRouter(event: MouseEvent) {
  prevented = event.defaultPrevented;
  event.preventDefault();
}

function link(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  a.innerHTML = "<span>go</span>";
  document.body.append(a);
  return a;
}

function click(a: HTMLAnchorElement, init: MouseEventInit = {}) {
  a.querySelector("span")!.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
  );
}

/** Resolves the next time the router reports a move, for Back and Forward. */
function nextMove(): Promise<void> {
  return new Promise<void>((resolve) => {
    const off = subscribe(() => {
      off();
      resolve();
    });
  });
}

async function go(move: "back" | "forward") {
  const moved = nextMove();
  window.history[move]();
  await moved;
  settle();
}

function heading(): HTMLHeadingElement {
  const h1 = document.createElement("h1");
  h1.setAttribute("data-page-title", "");
  h1.tabIndex = -1;
  document.body.append(h1);
  return h1;
}

/** Gives an element a place in the window. jsdom has no layout of its own. */
function place(element: HTMLElement, top: number, height = 20) {
  element.getBoundingClientRect = () => new DOMRect(0, top, 100, height);
}

beforeEach(() => {
  prevented = null;
  stop = startRouter();
  window.addEventListener("click", afterRouter);
});

afterEach(() => {
  window.removeEventListener("click", afterRouter);
  stop();
  document.body.innerHTML = "";
});

describe("link interception", () => {
  it("takes a plain click on a same-origin link", () => {
    const seen = vi.fn();
    const off = subscribe(seen);
    click(link("/proof"));
    off();
    expect(prevented).toBe(true);
    expect(getLocation()).toBe("/proof");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("keeps the query string and the hash", () => {
    click(link("/c/ga-chastain-frey?nointro#stage"));
    expect(getLocation()).toBe("/c/ga-chastain-frey?nointro#stage");
  });

  it.each([
    ["a meta click", { metaKey: true }],
    ["a control click", { ctrlKey: true }],
    ["a shift click", { shiftKey: true }],
    ["an alt click", { altKey: true }],
    ["a middle click", { button: 1 }],
  ])("leaves %s to the browser", (_, init) => {
    click(link("/proof"), init);
    expect(prevented).toBe(false);
    expect(getLocation()).toBe("/");
  });

  it.each([
    ["another origin", "https://example.org/proof", {}],
    ["a new tab", "/proof", { target: "_blank" }],
    ["a download", "/proof", { download: "" }],
    ["an external rel", "/proof", { rel: "external" }],
    ["a server route", "/api/health", {}],
    ["a file", "/assets/report.pdf", {}],
    ["a mail link", "mailto:someone@example.org", {}],
  ])("leaves a link to %s to the browser", (_, href, attrs) => {
    click(link(href, attrs));
    expect(prevented).toBe(false);
    expect(getLocation()).toBe("/");
  });

  it("leaves a click that something else already handled", () => {
    const a = link("/proof");
    a.addEventListener("click", (event) => event.preventDefault());
    click(a);
    expect(getLocation()).toBe("/");
  });
});

describe("scroll", () => {
  function scrolledTo(y: number) {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  }

  afterEach(() => {
    scrolledTo(0);
  });

  it("starts a new page at the top", () => {
    navigate("/proof");
    settle();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("scrolls to the element a hash names, and focuses it", () => {
    const target = document.createElement("section");
    target.id = "judges";
    target.scrollIntoView = vi.fn();
    document.body.append(target);
    navigate("/about#judges");
    settle();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target).toHaveFocus();
  });

  it("falls back to the top when the hash names nothing", () => {
    navigate("/about#nothing-here");
    settle();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("puts the page back where it was on the way back", async () => {
    scrolledTo(240);
    navigate("/proof");
    settle();
    scrolledTo(0);

    await go("back");
    expect(getLocation()).toBe("/");
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 240);
  });

  it("does not add a history entry for the page it is already on", () => {
    navigate("/proof");
    const before = window.history.length;
    navigate("/proof");
    expect(window.history.length).toBe(before);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("replaces the entry when asked", () => {
    const before = window.history.length;
    navigate("/about", { replace: true });
    expect(window.history.length).toBe(before);
    expect(getLocation()).toBe("/about");
  });
});

describe("focus", () => {
  it("goes to the page heading after a new move", () => {
    const h1 = heading();
    click(link("/proof"));
    settle();
    expect(h1).toHaveFocus();
  });

  it("returns to the link that started the move on the way back", async () => {
    heading();
    const a = link("/proof");
    click(a);
    settle();
    await go("back");
    expect(a).toHaveFocus();
    // A link is focusable as it is. It must stay in the Tab order.
    expect(a.hasAttribute("tabindex")).toBe(false);
  });

  it("finds the same link again when the page was drawn again", async () => {
    heading();
    link("/proof");
    const second = link("/proof");
    click(second);
    settle();
    for (const a of document.querySelectorAll("a")) a.remove();
    link("/about");
    link("/proof");
    const redrawn = link("/proof");
    await go("back");
    expect(redrawn).toHaveFocus();
  });

  it("falls back to the page heading when the link is gone", async () => {
    const h1 = heading();
    const a = link("/proof");
    click(a);
    settle();
    a.remove();
    await go("back");
    expect(h1).toHaveFocus();
  });

  it("returns to the control that had focus when a move was not a link click", async () => {
    heading();
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    navigate("/proof");
    settle();
    await go("back");
    expect(button).toHaveFocus();
  });

  it("returns to where the reader was on the way forward", async () => {
    const h1 = heading();
    click(link("/proof"));
    settle();
    const more = document.createElement("button");
    more.id = "more";
    document.body.append(more);
    more.focus();
    await go("back");
    expect(more).not.toHaveFocus();
    await go("forward");
    expect(getLocation()).toBe("/proof");
    expect(more).toHaveFocus();
    expect(h1).not.toHaveFocus();
  });

  it("finds a control again by its id when the page was drawn again", async () => {
    heading();
    click(link("/proof"));
    settle();
    const more = document.createElement("button");
    more.id = "more";
    document.body.append(more);
    more.focus();
    await go("back");
    more.remove();
    const redrawn = document.createElement("button");
    redrawn.id = "more";
    document.body.append(redrawn);
    await go("forward");
    expect(redrawn).toHaveFocus();
  });

  describe("after Back, when the reader had scrolled away from the control", () => {
    function mainRegion(): HTMLElement {
      const main = document.createElement("main");
      main.tabIndex = -1;
      document.body.append(main);
      // The region runs from above the window to below it.
      place(main, -300, 2000);
      return main;
    }

    it("uses the page heading when that is on screen", async () => {
      const h1 = heading();
      const a = link("/proof");
      click(a);
      settle();
      place(a, -500);
      place(h1, 40);
      await go("back");
      expect(h1).toHaveFocus();
    });

    it("does not put focus on a control below the window either", async () => {
      const h1 = heading();
      const a = link("/proof");
      click(a);
      settle();
      place(a, window.innerHeight + 10);
      place(h1, 40);
      await go("back");
      expect(h1).toHaveFocus();
    });

    it("does not count a zero-size control inside the window as on screen", async () => {
      const h1 = heading();
      const a = link("/proof");
      click(a);
      settle();
      a.getBoundingClientRect = () => new DOMRect(100, 100, 0, 0);
      place(h1, 40);
      await go("back");
      expect(h1).toHaveFocus();
      expect(a).not.toHaveFocus();
    });

    it("counts a control that is partly in the window as on screen", async () => {
      heading();
      const a = link("/proof");
      click(a);
      settle();
      place(a, -10);
      await go("back");
      expect(a).toHaveFocus();
    });

    it("moves to the main region when the heading is off screen as well", async () => {
      const h1 = heading();
      const main = mainRegion();
      const a = link("/proof");
      click(a);
      settle();
      place(a, -100);
      place(h1, -280);
      await go("back");
      expect(main).toHaveFocus();
      expect(a).not.toHaveFocus();
      expect(h1).not.toHaveFocus();
    });

    it("leaves focus where it is when nothing it may focus is on screen", async () => {
      const h1 = heading();
      const a = link("/proof");
      click(a);
      settle();
      place(a, -100);
      place(h1, -280);
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      elsewhere.focus();
      await go("back");
      expect(elsewhere).toHaveFocus();
    });
  });

  it("puts a new move on the heading without asking where the heading is", () => {
    // A new move scrolls to the top first, so the heading is there.
    const h1 = heading();
    place(h1, -280);
    click(link("/proof"));
    settle();
    expect(h1).toHaveFocus();
  });
});

describe("a page that renders after the move", () => {
  function scrolledTo(y: number) {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  }
  function section(id: string) {
    const target = document.createElement("section");
    target.id = id;
    target.scrollIntoView = vi.fn();
    document.body.append(target);
    return target;
  }

  afterEach(() => {
    scrolledTo(0);
  });

  it("goes to the anchor once its section is there, and focuses it after a click", () => {
    heading();
    click(link("/proof#proof-speed"));
    settle();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
    // Nothing is there yet: a later call that still finds nothing keeps waiting.
    settleLate();
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target).toHaveFocus();
    // Done once: a later render does not pull the reader back.
    settleLate();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("goes to a deep link's anchor on a cold load, without taking focus", () => {
    stop();
    window.history.replaceState(null, "", "/proof#proof-speed");
    stop = startRouter();
    settle();
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target).not.toHaveFocus();
  });

  it("leaves the page where the reader scrolled it while the section loaded", () => {
    click(link("/proof#proof-speed"));
    settle();
    scrolledTo(300);
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("forgets the anchor once the reader moves on", () => {
    click(link("/proof#proof-speed"));
    settle();
    navigate("/about");
    settle();
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("puts focus back on the heading when the page that loaded drew a new one", () => {
    const loading = heading();
    click(link("/proof"));
    settle();
    expect(loading).toHaveFocus();
    // The loading frame's heading is replaced by the page's own.
    loading.remove();
    const loaded = heading();
    settleLate();
    expect(loaded).toHaveFocus();
  });

  it("does nothing for the next page before that page's own move settles", async () => {
    // React runs a page's own effects before the router's, so a page that calls settleLate()
    // as it mounts runs before settle() has taken the move to it.
    const first = heading();
    click(link("/proof"));
    settle();
    expect(first).toHaveFocus();
    click(link("/about"));
    first.remove();
    const second = heading();
    settleLate();
    expect(second).not.toHaveFocus();
    settle();
    expect(second).toHaveFocus();
    // The same on Back.
    second.remove();
    const third = heading();
    const moved = nextMove();
    window.history.back();
    await moved;
    settleLate();
    expect(third).not.toHaveFocus();
  });

  it("leaves scroll and focus alone when the reader focused a control while the section loaded", () => {
    heading();
    click(link("/proof#proof-speed"));
    settle();
    const sound = document.createElement("button");
    document.body.append(sound);
    sound.focus();
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(sound).toHaveFocus();
  });

  it.each(["pointerdown", "keydown", "wheel", "touchstart"])(
    "stands down after the reader's %s, even back where it started",
    (type) => {
      const loading = heading();
      click(link("/proof#proof-speed"));
      settle();
      // The reader acts, then ends up where they were: same scroll, nothing focused.
      window.dispatchEvent(new Event(type));
      loading.remove();
      document.body.focus();
      heading();
      const target = section("proof-speed");
      settleLate();
      expect(target.scrollIntoView).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    },
  );

  it("stands down after focus visits a control and comes back to the body", () => {
    heading();
    click(link("/proof#proof-speed"));
    settle();
    const sound = document.createElement("button");
    document.body.append(sound);
    sound.focus();
    sound.blur();
    expect(document.activeElement).toBe(document.body);
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("does not count its own focus on the new heading as the reader's", () => {
    const loading = heading();
    click(link("/proof#proof-speed"));
    settle();
    loading.remove();
    const loaded = heading();
    settleLate();
    expect(loaded).toHaveFocus();
    const target = section("proof-speed");
    settleLate();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target).toHaveFocus();
  });

  it("puts focus back on the heading after Back when the page that loaded drew a new one", async () => {
    const there = heading();
    place(there, 40);
    const a = link("/proof");
    click(a);
    settle();
    a.getBoundingClientRect = () => new DOMRect(100, 100, 0, 0);
    // Back puts focus on the heading, the first thing on screen it may focus.
    await go("back");
    expect(there).toHaveFocus();
    there.remove();
    const loaded = heading();
    settleLate();
    expect(loaded).toHaveFocus();
  });

  it("leaves focus where the reader put it while the page loaded", () => {
    const loading = heading();
    click(link("/proof"));
    settle();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    loading.remove();
    heading();
    settleLate();
    expect(elsewhere).toHaveFocus();
  });
});

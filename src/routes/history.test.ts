import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocation, navigate, settle, startRouter, subscribe } from "./history";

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

    const moved = new Promise<void>((resolve) => {
      const off = subscribe(() => {
        off();
        resolve();
      });
    });
    window.history.back();
    await moved;
    settle();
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

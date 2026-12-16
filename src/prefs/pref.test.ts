import { afterEach, describe, expect, it, vi } from "vitest";
import { readPref, subscribePrefs, writePref } from "./pref";

const KEY = "sw:sound";

/** Makes storage refuse writes, as a full or switched-off store does. */
function refuseWrites() {
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
}

/** What this tab sees when another tab changes localStorage. */
function fromAnotherTab(key: string | null, newValue: string | null, area = window.localStorage) {
  window.dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: area }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a choice that could not be saved", () => {
  it("still holds for this visit", () => {
    refuseWrites();
    writePref(KEY, "on");
    expect(readPref(KEY)).toBe("on");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("gives way to a newer choice from another tab", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    refused.mockRestore();

    const seen = vi.fn();
    const off = subscribePrefs(seen);
    window.localStorage.setItem(KEY, "off");
    fromAnotherTab(KEY, "off");
    off();

    expect(readPref(KEY)).toBe("off");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("gives way even when nothing was listening at the time it failed", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    refused.mockRestore();
    window.localStorage.setItem(KEY, "off");
    fromAnotherTab(KEY, "off");
    expect(readPref(KEY)).toBe("off");
  });

  it("gives way when another tab removes the choice", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    refused.mockRestore();
    fromAnotherTab(KEY, null);
    expect(readPref(KEY)).toBeNull();
  });

  it("gives way when another tab clears storage", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    writePref("sw:motion", "reduce");
    refused.mockRestore();

    const seen = vi.fn();
    const off = subscribePrefs(seen);
    window.localStorage.clear();
    fromAnotherTab(null, null);
    off();

    expect(readPref(KEY)).toBeNull();
    expect(readPref("sw:motion")).toBeNull();
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("is kept when another tab changes a different choice", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    refused.mockRestore();
    fromAnotherTab("sw:motion", "reduce");
    expect(readPref(KEY)).toBe("on");
  });

  it("is kept when the change is in session storage", () => {
    const refused = refuseWrites();
    writePref(KEY, "on");
    refused.mockRestore();
    fromAnotherTab(KEY, "off", window.sessionStorage);
    fromAnotherTab(null, null, window.sessionStorage);
    expect(readPref(KEY)).toBe("on");
  });
});

describe("subscribePrefs", () => {
  it("calls back on a local write and on a change from another tab", () => {
    const seen = vi.fn();
    const off = subscribePrefs(seen);
    writePref(KEY, "on");
    fromAnotherTab(KEY, "off");
    expect(seen).toHaveBeenCalledTimes(2);
    off();
    writePref(KEY, "on");
    fromAnotherTab(KEY, "off");
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

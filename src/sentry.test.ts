import { beforeEach, describe, expect, it, vi } from "vitest";
import { initSentry } from "./sentry";

const { init } = vi.hoisted(() => ({ init: vi.fn() }));
vi.mock("@sentry/react", () => ({ init }));

describe("initSentry", () => {
  beforeEach(() => {
    init.mockClear();
  });

  it("does nothing when no DSN is set", () => {
    expect(initSentry(undefined)).toBe(false);
    expect(initSentry("")).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it("starts Sentry when a DSN is set", () => {
    const dsn = "https://placeholder@sentry.invalid/1";
    expect(initSentry(dsn)).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn, dataCollection: { userInfo: false, cookies: false } }),
    );
  });
});

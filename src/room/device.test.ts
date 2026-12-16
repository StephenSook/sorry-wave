import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deviceKey,
  deviceKeyHash,
  forgetRoom,
  rememberRoom,
  savedRoom,
  ROOM_REUSE_MARGIN_MS,
} from "./device";

describe("device key", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it("is random, 64 hex characters, made once per browser and kept", () => {
    const first = deviceKey();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(deviceKey()).toBe(first);
    window.localStorage.clear();
    expect(deviceKey()).not.toBe(first);
  });

  it("sends only its SHA-256, never the key itself", async () => {
    const key = deviceKey();
    const hash = await deviceKeyHash();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(key);
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)),
    );
    expect(hash).toBe(Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(""));
  });
});

describe("saved room", () => {
  beforeEach(() => window.localStorage.clear());

  it("reuses a room for the same corner and kind while it has time left", () => {
    const now = 1_000_000;
    rememberRoom("chi-halsted-roosevelt", "public", { roomId: "r1", expiresAt: now + 3_600_000 });
    expect(savedRoom("chi-halsted-roosevelt", "public", now)).toEqual({
      roomId: "r1",
      expiresAt: now + 3_600_000,
    });
    expect(savedRoom("chi-halsted-roosevelt", "judge", now)).toBeNull();
    expect(savedRoom("nyc-atlantic-flatbush", "public", now)).toBeNull();
  });

  it("drops a room about to expire, and a forgotten one", () => {
    const now = 1_000_000;
    rememberRoom("chi-halsted-roosevelt", "public", {
      roomId: "r1",
      expiresAt: now + ROOM_REUSE_MARGIN_MS - 1,
    });
    expect(savedRoom("chi-halsted-roosevelt", "public", now)).toBeNull();
    rememberRoom("chi-halsted-roosevelt", "public", { roomId: "r2", expiresAt: now + 9e6 });
    forgetRoom("chi-halsted-roosevelt", "public");
    expect(savedRoom("chi-halsted-roosevelt", "public", now)).toBeNull();
  });

  it("ignores a saved value that is not a room", () => {
    window.localStorage.setItem("sw:room:chi-halsted-roosevelt:public", "{not json");
    expect(savedRoom("chi-halsted-roosevelt", "public", 0)).toBeNull();
    window.localStorage.setItem(
      "sw:room:chi-halsted-roosevelt:public",
      JSON.stringify({ roomId: "../x", expiresAt: 9e15 }),
    );
    expect(savedRoom("chi-halsted-roosevelt", "public", 0)).toBeNull();
  });
});

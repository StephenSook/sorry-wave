import { act, renderHook } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savedRoom } from "./device";
import { useRoomClient } from "./useRoomClient";

// TEST DATA: room ids and words below are made up for this test. No backend is called.

const handlers: Record<string, ReturnType<typeof vi.fn>> = {};

vi.mock("convex/react", () => ({
  useMutation: (ref: unknown) => handlers[getFunctionName(ref as never)],
  useAction: (ref: unknown) => handlers[getFunctionName(ref as never)],
}));

const SLUG = "chi-halsted-roosevelt";
const CLAIM = {
  words: "",
  fromLeg: "roosevelt-w",
  movement: "LEFT" as const,
  progress: 1,
  engine: "typed" as const,
};
const ARGS = {
  text: "A car turning left.",
  engine: "typed" as const,
  consent: { publicCorner: false, storeWords: true, trainingDisclosed: false },
};
const ADDED = {
  accountId: "acc1",
  fromLeg: "roosevelt-w",
  movement: "LEFT",
  matchCount: 1,
  stamp: "MATCH",
  basis: "records",
  held: false,
};

let rooms = 0;

beforeEach(() => {
  window.localStorage.clear();
  rooms = 0;
  handlers["rooms:open"] = vi.fn(async () => ({
    roomId: `room${++rooms}`,
    expiresAt: Date.now() + 864e5,
  }));
  handlers["rooms:pushPartial"] = vi.fn(async () => ({ written: true }));
  handlers["accounts:add"] = vi.fn(async () => ADDED);
  handlers["speech:mintToken"] = vi.fn(async () => ({ ok: false, reason: "OFF" }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useRoomClient", () => {
  it("opens no room until asked, then one room for calls that race, and remembers it", async () => {
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    expect(handlers["rooms:open"]).not.toHaveBeenCalled();
    expect(result.current.room).toBeNull();

    const [a, b] = await act(() => Promise.all([result.current.ensure(), result.current.ensure()]));
    expect(a).toEqual(b);
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(1);
    const [args] = handlers["rooms:open"].mock.calls[0];
    expect(args).toMatchObject({ cornerSlug: SLUG, kind: "public" });
    expect(args.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(args.keyHash).not.toBe(window.localStorage.getItem("sw:device"));
    expect(result.current.room).toEqual({ roomId: "room1", keyHash: args.keyHash });
    expect(savedRoom(SLUG, "public")?.roomId).toBe("room1");

    // Another view of the same corner reuses the saved room.
    const again = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => again.result.current.ensure());
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(1);
    expect(again.result.current.room?.roomId).toBe("room1");
  });

  it("sends the claim before the account", async () => {
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    const added = await act(() => result.current.save(ARGS, CLAIM));
    expect(added).toEqual(ADDED);
    expect(handlers["rooms:pushPartial"].mock.calls[0][0]).toMatchObject({
      roomId: "room1",
      ...CLAIM,
    });
    expect(handlers["accounts:add"].mock.calls[0][0]).toMatchObject({ roomId: "room1", ...ARGS });
    expect(handlers["rooms:pushPartial"].mock.invocationCallOrder[0]).toBeLessThan(
      handlers["accounts:add"].mock.invocationCallOrder[0],
    );
  });

  it("replaces a room the server no longer takes, once, then saves in the new one", async () => {
    handlers["accounts:add"] = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError({ code: "EXPIRED" }))
      .mockResolvedValueOnce(ADDED);
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.save(ARGS, CLAIM));
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(2);
    expect(handlers["accounts:add"].mock.calls.map((c) => c[0].roomId)).toEqual(["room1", "room2"]);
    expect(savedRoom(SLUG, "public")?.roomId).toBe("room2");
  });

  it("does not retry other refusals, nor a second stale room", async () => {
    handlers["accounts:add"] = vi.fn(async () => {
      throw new ConvexError({ code: "SLOW_DOWN" });
    });
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await expect(act(() => result.current.save(ARGS, CLAIM))).rejects.toThrow();
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);

    // The hook holds the mutation it was given, as the Convex hook's stable function is.
    handlers["accounts:add"].mockReset().mockImplementation(async () => {
      throw new ConvexError({ code: "WRONG_KEY" });
    });
    await expect(act(() => result.current.save(ARGS, CLAIM))).rejects.toThrow();
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(2);
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(2);
  });
});

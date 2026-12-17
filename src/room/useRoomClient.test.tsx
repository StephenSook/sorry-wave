import { act, renderHook } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savedRoom } from "./device";
import { PUSH_EVERY_MS } from "./pusher";
import { setTimingWriter } from "../speech/trace";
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
  fromLeg: "roosevelt-w",
  movement: "LEFT" as const,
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
  handlers["rooms:stop"] = vi.fn(async () => null);
  handlers["accounts:add"] = vi.fn(async () => ADDED);
  handlers["speech:mintToken"] = vi.fn(async () => ({ ok: false, reason: "OFF" }));
});

afterEach(() => {
  vi.restoreAllMocks();
  setTimingWriter(() => {});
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

  it("saves the chosen leg even when both claim writes fail and the room still says east", async () => {
    const push = handlers["rooms:pushPartial"];
    push.mockResolvedValue({ written: false });
    // TEST DATA: the room still holds the other tab's approach.
    handlers["accounts:add"].mockImplementation(async ({ fromLeg }) => ({
      ...ADDED,
      fromLeg: fromLeg ?? "roosevelt-e",
    }));
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.ensure());
    const written = await act(() => result.current.pusher.flush(CLAIM));
    expect(written).toBe(false);
    expect(push).toHaveBeenCalledTimes(2);
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();

    const added = await act(() => result.current.save(ARGS));
    expect(added.fromLeg).toBe("roosevelt-w");
    expect(handlers["accounts:add"]).toHaveBeenCalledExactlyOnceWith({
      ...result.current.room,
      ...ARGS,
    });
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("binds the save to the confirmed leg, writes nothing else to the room, and drops a waiting push", async () => {
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.ensure());
    // One push goes out now; the next waits for the end of the second.
    act(() => result.current.pusher.push({ ...CLAIM, words: "a car", progress: 0.4 }));
    act(() => result.current.pusher.push({ ...CLAIM, words: "a car turning", progress: 0.4 }));
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);

    const added = await act(() => result.current.save(ARGS));
    expect(added).toEqual(ADDED);
    expect(handlers["accounts:add"].mock.calls[0][0]).toMatchObject({
      roomId: "room1",
      ...ARGS,
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    });
    // The save itself writes nothing to the room, and the waiting push never lands after it.
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 100)));
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
  });

  it("writes one convex.save_account sample per save", async () => {
    const write = vi.fn();
    setTimingWriter(write);
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.save(ARGS));
    expect(write.mock.calls).toEqual([[{ name: "convex.save_account", ms: expect.any(Number) }]]);
  });

  it("writes one save sample when a stale room is replaced, and keeps a save the writer throws on", async () => {
    const write = vi.fn(() => {
      throw new Error("test writer failure");
    });
    setTimingWriter(write);
    handlers["accounts:add"]
      .mockRejectedValueOnce(new ConvexError({ code: "EXPIRED" }))
      .mockResolvedValueOnce(ADDED);
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    expect(await act(() => result.current.save(ARGS))).toEqual(ADDED);
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("stop writes nothing when nothing was pushed, and takes a push off the room once", async () => {
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.ensure());
    act(() => result.current.stop("CANCELLED"));
    expect(handlers["rooms:stop"]).not.toHaveBeenCalled();

    act(() => result.current.pusher.push({ ...CLAIM, words: "a car", progress: 0.4 }));
    act(() => result.current.pusher.push({ ...CLAIM, words: "a car turning", progress: 0.4 }));
    act(() => result.current.stop("STOPPED"));
    act(() => result.current.stop("STOPPED"));
    expect(handlers["rooms:stop"]).toHaveBeenCalledTimes(1);
    expect(handlers["rooms:stop"]).toHaveBeenCalledWith({
      roomId: "room1",
      keyHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      reason: "STOPPED",
    });
    // The push that was waiting never lands after the stop.
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 100)));
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
  });

  it("clears a stopped voice arrow on a fast decline before the next push", async () => {
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.ensure());
    result.current.pusher.push({ ...CLAIM, engine: "voice", words: "turning left" });
    result.current.stop("STOPPED");
    result.current.pusher.push({ ...CLAIM, engine: "voice" });
    result.current.stop("CANCELLED");
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
    expect(handlers["rooms:stop"].mock.calls.map(([args]) => args.reason)).toEqual([
      "STOPPED",
      "CANCELLED",
    ]);
  });

  it("replaces a room the server no longer takes, once, then saves in the new one", async () => {
    handlers["accounts:add"] = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError({ code: "EXPIRED" }))
      .mockResolvedValueOnce(ADDED);
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await act(() => result.current.save(ARGS));
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(2);
    expect(handlers["accounts:add"].mock.calls.map((c) => c[0].roomId)).toEqual(["room1", "room2"]);
    expect(savedRoom(SLUG, "public")?.roomId).toBe("room2");
  });

  it("does not retry other refusals, nor a second stale room", async () => {
    handlers["accounts:add"] = vi.fn(async () => {
      throw new ConvexError({ code: "SLOW_DOWN" });
    });
    const { result } = renderHook(() => useRoomClient(SLUG, "public"));
    await expect(act(() => result.current.save(ARGS))).rejects.toThrow();
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);

    // The hook holds the mutation it was given, as the Convex hook's stable function is.
    handlers["accounts:add"].mockReset().mockImplementation(async () => {
      throw new ConvexError({ code: "WRONG_KEY" });
    });
    await expect(act(() => result.current.save(ARGS))).rejects.toThrow();
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(2);
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(2);
  });
});

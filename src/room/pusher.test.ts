import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPusher, PUSH_EVERY_MS, type PartialPush } from "./pusher";

const at = (words: string): PartialPush => ({ words, progress: 0.5, engine: "voice" });

describe("createPusher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends at most about once a second, always ending on the newest words", async () => {
    const send = vi.fn(async () => ({ written: true }));
    const pusher = createPusher(send);
    pusher.push(at("a"));
    pusher.push(at("a car"));
    pusher.push(at("a car turning"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(at("a"));

    await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS - 1);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(at("a car turning"));

    // Nothing new: nothing more is sent.
    await vi.advanceTimersByTimeAsync(5 * PUSH_EVERY_MS);
    expect(send).toHaveBeenCalledTimes(2);
    pusher.cancel();
  });

  it("over ten seconds of words, sends no more than eleven times", async () => {
    const send = vi.fn(async () => ({ written: true }));
    const pusher = createPusher(send);
    for (let ms = 0; ms < 10_000; ms += 50) {
      pusher.push(at(`w${ms}`));
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS);
    expect(send.mock.calls.length).toBeLessThanOrEqual(11);
    expect(send).toHaveBeenLastCalledWith(at("w9950"));
  });

  it("flush sends now, and once more after the server's gap when it was not written", async () => {
    const send = vi
      .fn<(p: PartialPush) => Promise<{ written: boolean }>>()
      .mockResolvedValueOnce({ written: false })
      .mockResolvedValue({ written: true });
    const pusher = createPusher(send);
    const done = pusher.flush({ ...at(""), fromLeg: "roosevelt-w", movement: "LEFT" });
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(600);
    await expect(done).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].fromLeg).toBe("roosevelt-w");
  });

  it("drops a pending push when flushed, and never throws on a failed send", async () => {
    const send = vi
      .fn<(p: PartialPush) => Promise<{ written: boolean }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ written: true });
    const pusher = createPusher(send);
    pusher.push(at("one"));
    pusher.push(at("two"));
    await expect(pusher.flush(at("final"))).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(3 * PUSH_EVERY_MS);
    expect(send.mock.calls.map((c) => c[0].words)).toEqual(["one", "final"]);
  });
});

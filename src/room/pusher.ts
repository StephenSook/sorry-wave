// Sends the words so far, and the arrow read from them, to the room (rooms.pushPartial) at
// most about once a second, so every screen on the room can follow. The newest value always
// goes out in the end while connected. Sending is best effort: a failed send is dropped, never thrown, and the
// next one carries the newest words anyway.
import type { Maneuver } from "../../convex/parse/grammar";

/** How often the room hears the words, at most. */
export const PUSH_EVERY_MS = 1000;
/**
 * The server ignores a partial within this long of the last one while someone talks
 * (PUSH_MIN_GAP_MS in convex/rooms.ts). A flush that was not written waits this long, once.
 */
export const SERVER_GAP_MS = 550;

export type PushEngine = "voice" | "typed" | "tap" | "replay";

export interface PartialPush {
  words: string;
  fromLeg?: string;
  movement?: Maneuver;
  progress: number;
  engine: PushEngine;
}

export interface Pusher {
  /** The newest words. Sent now when a second has passed, else at the end of the second. */
  push(partial: PartialPush, connected?: () => boolean): void;
  /** Sends this value now, replacing any waiting one. True once the room has it. */
  flush(partial: PartialPush): Promise<boolean>;
  /** Drops any waiting value. */
  cancel(): void;
}

export function createPusher(
  send: (partial: PartialPush) => Promise<{ written: boolean }>,
): Pusher {
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let pending: { partial: PartialPush; connected?: () => boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const sendSafely = async (partial: PartialPush): Promise<boolean> => {
    lastSentAt = Date.now();
    try {
      return (await send(partial)).written;
    } catch {
      return false;
    }
  };

  const sendPending = () => {
    timer = undefined;
    if (pending === null) return;
    const next = pending;
    pending = null;
    if (!next.connected || next.connected()) void sendSafely(next.partial);
  };

  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = null;
  };

  return {
    push(partial, connected) {
      pending = { partial, connected };
      if (timer !== undefined) return;
      const wait = lastSentAt + PUSH_EVERY_MS - Date.now();
      if (wait <= 0) sendPending();
      else timer = setTimeout(sendPending, wait);
    },
    async flush(partial) {
      cancel();
      if (await sendSafely(partial)) return true;
      await new Promise((resolve) => setTimeout(resolve, SERVER_GAP_MS));
      return sendSafely(partial);
    },
    cancel,
  };
}

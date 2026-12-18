import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useMemo, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Maneuver } from "../../convex/parse/grammar";
import type { MintResult } from "../../convex/speech";
import { deviceKeyHash, forgetRoom, rememberRoom, savedRoom, type RoomKind } from "./device";
import { createPusher, type PartialPush, type Pusher } from "./pusher";
import { timeStep } from "../speech/trace";

export interface RoomRef {
  roomId: Id<"rooms">;
  keyHash: string;
}

export interface AddArgs {
  text: string;
  words?: string;
  /** The approach of the arrow the person confirmed: the server saves this leg. */
  fromLeg: string;
  /** The turn this page read from the same words. */
  movement: Maneuver;
  engine: "voice" | "typed" | "tap";
  consent: { publicCorner: boolean; storeWords: boolean; trainingDisclosed: boolean };
}

/** The refusal code a Convex function threw, or null for any other error. */
export function refusalCode(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data = error.data as { code?: unknown } | null;
  return typeof data?.code === "string" ? data.code : null;
}

/** Codes that mean this browser's saved room can no longer be written: open a new one. */
const STALE_ROOM = new Set(["NO_ROOM", "WRONG_KEY", "EXPIRED"]);

interface RoomCalls {
  open: (args: {
    cornerSlug: string;
    keyHash: string;
    kind: RoomKind;
  }) => Promise<{ roomId: Id<"rooms">; expiresAt: number }>;
  push: (args: RoomRef & PartialPush) => Promise<{ written: boolean }>;
  stop: (args: RoomRef & { reason: StopReason }) => Promise<null>;
  add: (args: RoomRef & AddArgs) => Promise<AddResult>;
  mintToken: (args: { keyHash: string; roomId: Id<"rooms"> }) => Promise<MintResult>;
}

export type AddResult = FunctionReturnType<typeof api.accounts.add>;

/** STOPPED keeps the arrow on the room for a save; CANCELLED takes it off (rooms.stop). */
export type StopReason = "STOPPED" | "CANCELLED";

/** The room calls for one corner and kind, with the room it holds kept outside React. */
function createRoomClient(
  slug: string,
  kind: RoomKind,
  calls: RoomCalls,
  onRoom: (room: RoomRef | null) => void,
) {
  let held: RoomRef | null = null;
  let opening: Promise<RoomRef> | null = null;
  // STOPPED clears words but still leaves an arrow that a decline must remove.
  let shared: "live" | "stopped" | null = null;

  const ensure = (): Promise<RoomRef> => {
    if (held) return Promise.resolve(held);
    opening ??= (async () => {
      const keyHash = await deviceKeyHash();
      const saved = savedRoom(slug, kind);
      let roomId: Id<"rooms">;
      if (saved) {
        roomId = saved.roomId as Id<"rooms">;
      } else {
        const opened = await calls.open({ cornerSlug: slug, keyHash, kind });
        rememberRoom(slug, kind, { roomId: opened.roomId, expiresAt: opened.expiresAt });
        roomId = opened.roomId;
      }
      held = { roomId, keyHash };
      onRoom(held);
      return held;
    })().finally(() => {
      opening = null;
    });
    return opening;
  };

  const forget = () => {
    forgetRoom(slug, kind);
    held = null;
    onRoom(null);
  };

  const pusher: Pusher = createPusher(async (partial) => {
    if (held === null) return { written: false };
    shared = "live";
    return calls.push({ ...held, ...partial });
  });

  /**
   * Takes this page's words (and, when CANCELLED, its arrow) off the room at once, and drops
   * any push still waiting. Writes nothing when nothing was pushed. Best effort: if the call
   * fails, the server's own clearing (rooms.clearQuietWords) still removes the words.
   */
  const stop = (reason: StopReason) => {
    pusher.cancel();
    if (held === null || shared === null) return;
    if (reason === "STOPPED" && shared === "stopped") return;
    shared = reason === "STOPPED" ? "stopped" : null;
    calls.stop({ ...held, reason }).catch(() => {});
  };

  /**
   * Saves an account. The leg rides with the save, so nothing on the room (which another tab
   * can write) decides it. A waiting push is dropped first, so it cannot land after the
   * account and replace it on a second screen. A saved room that is gone or expired is
   * replaced once, then retried.
   */
  const saveOnce = async (args: AddArgs): Promise<AddResult> => {
    for (let attempt = 0; ; attempt++) {
      const ref = await ensure();
      try {
        pusher.cancel();
        const added = await calls.add({ ...ref, ...args });
        // The land replaced whatever was on the room, words cleared.
        shared = null;
        return added;
      } catch (error) {
        const code = refusalCode(error);
        if (attempt === 0 && code !== null && STALE_ROOM.has(code)) {
          stop("CANCELLED");
          forget();
          continue;
        }
        throw error;
      }
    }
  };

  /** One "Save answered" time per save, from the tap to the answer (saved or refused), retry included. */
  const save = (args: AddArgs): Promise<AddResult> =>
    timeStep("convex.save_account", () => saveOnce(args));

  const mint = async (): Promise<MintResult> => {
    const ref = await ensure();
    return calls.mintToken({ keyHash: ref.keyHash, roomId: ref.roomId });
  };

  const isCurrent = (roomId: RoomRef["roomId"]) => held?.roomId === roomId;
  return { ensure, pusher, stop, save, mint, isCurrent };
}

/**
 * This browser's room at one corner, opened on first use (never on page load), and the calls
 * that write to it. Only the device key's SHA-256 is sent.
 */
export function useRoomClient(slug: string, kind: RoomKind) {
  const open = useMutation(api.rooms.open);
  const push = useMutation(api.rooms.pushPartial);
  const stop = useMutation(api.rooms.stop);
  const add = useMutation(api.accounts.add);
  const mintToken = useAction(api.speech.mintToken);
  const [room, setRoom] = useState<RoomRef | null>(null);
  const client = useMemo(
    () => createRoomClient(slug, kind, { open, push, stop, add, mintToken }, setRoom),
    [slug, kind, open, push, stop, add, mintToken],
  );
  return { room, ...client };
}

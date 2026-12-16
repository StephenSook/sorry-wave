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
  add: (args: RoomRef & AddArgs) => Promise<AddResult>;
  mintToken: (args: { keyHash: string; roomId: Id<"rooms"> }) => Promise<MintResult>;
}

export type AddResult = FunctionReturnType<typeof api.accounts.add>;

/** The room calls for one corner and kind, with the room it holds kept outside React. */
function createRoomClient(
  slug: string,
  kind: RoomKind,
  calls: RoomCalls,
  onRoom: (room: RoomRef | null) => void,
) {
  let held: RoomRef | null = null;
  let opening: Promise<RoomRef> | null = null;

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
    return calls.push({ ...held, ...partial });
  });

  /**
   * Saves an account. The leg rides with the save, so nothing on the room (which another tab
   * can write) decides it. A waiting push is dropped first, so it cannot land after the
   * account and replace it on a second screen. A saved room that is gone or expired is
   * replaced once, then retried.
   */
  const save = async (args: AddArgs): Promise<AddResult> => {
    for (let attempt = 0; ; attempt++) {
      const ref = await ensure();
      try {
        pusher.cancel();
        return await calls.add({ ...ref, ...args });
      } catch (error) {
        const code = refusalCode(error);
        if (attempt === 0 && code !== null && STALE_ROOM.has(code)) {
          forget();
          continue;
        }
        throw error;
      }
    }
  };

  const mint = async (): Promise<MintResult> => {
    const ref = await ensure();
    return calls.mintToken({ keyHash: ref.keyHash, roomId: ref.roomId });
  };

  return { ensure, pusher, save, mint };
}

/**
 * This browser's room at one corner, opened on first use (never on page load), and the calls
 * that write to it. Only the device key's SHA-256 is sent.
 */
export function useRoomClient(slug: string, kind: RoomKind) {
  const open = useMutation(api.rooms.open);
  const push = useMutation(api.rooms.pushPartial);
  const add = useMutation(api.accounts.add);
  const mintToken = useAction(api.speech.mintToken);
  const [room, setRoom] = useState<RoomRef | null>(null);
  const client = useMemo(
    () => createRoomClient(slug, kind, { open, push, add, mintToken }, setRoom),
    [slug, kind, open, push, add, mintToken],
  );
  return { room, ...client };
}

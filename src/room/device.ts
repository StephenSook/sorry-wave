// This browser's device key and the room it last opened at each corner.
//
// The key is 32 random bytes made once per browser and kept in localStorage. Only its SHA-256
// ever leaves the browser: rooms.open stores the hash, and every write to the room sends it.
// Nothing here names a person. When storage refuses access, the key and rooms still hold for
// this visit.

const DEVICE = "sw:device";
const HEX_64 = /^[0-9a-f]{64}$/;
/** A Convex document id: letters and digits only. */
const ROOM_ID = /^[A-Za-z0-9]{1,64}$/;
/** A saved room is reused only while it has at least this long left. */
export const ROOM_REUSE_MARGIN_MS = 10 * 60 * 1000;

export type RoomKind = "public" | "judge";

export interface SavedRoom {
  roomId: string;
  expiresAt: number;
}

const memory = new Map<string, string>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string | null): void {
  const saved = storage();
  try {
    if (saved === null) throw new Error("no storage");
    if (value === null) saved.removeItem(key);
    else saved.setItem(key, value);
    memory.delete(key);
  } catch {
    // Storage is full or refused: a copy in memory holds for this visit.
    if (value === null) memory.delete(key);
    else memory.set(key, value);
  }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** This browser's device key, made on first use. */
export function deviceKey(): string {
  const saved = read(DEVICE);
  if (saved !== null && HEX_64.test(saved)) return saved;
  const key = hex(crypto.getRandomValues(new Uint8Array(32)));
  write(DEVICE, key);
  return key;
}

/** The SHA-256 of the device key, as 64 lowercase hex characters: what the server sees. */
export async function deviceKeyHash(): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceKey()));
  return hex(new Uint8Array(digest));
}

function roomKey(slug: string, kind: RoomKind): string {
  return `sw:room:${slug}:${kind}`;
}

/** The room this browser opened at this corner, while it has time left; else null. */
export function savedRoom(slug: string, kind: RoomKind, now = Date.now()): SavedRoom | null {
  const raw = read(roomKey(slug, kind));
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<SavedRoom>;
    if (typeof value.roomId !== "string" || !ROOM_ID.test(value.roomId)) return null;
    if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) return null;
    if (value.expiresAt - now < ROOM_REUSE_MARGIN_MS) return null;
    return { roomId: value.roomId, expiresAt: value.expiresAt };
  } catch {
    return null;
  }
}

export function rememberRoom(slug: string, kind: RoomKind, room: SavedRoom): void {
  write(roomKey(slug, kind), JSON.stringify(room));
}

export function forgetRoom(slug: string, kind: RoomKind): void {
  write(roomKey(slug, kind), null);
}

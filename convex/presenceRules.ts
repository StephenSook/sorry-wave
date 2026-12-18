// The rules for "N here now" on a corner page. No server imports, so the page's hook
// (src/components/HereNow.tsx) and the server (convex/presence.ts) read the same values.
//
// Budget, against Convex Free's 1,000,000 function calls a month: an open, visible tab sends
// one heartbeat every PRESENCE_INTERVAL_MS, 120 an hour. Each is counted here as 3 calls, the
// worst case (our mutation, the rate limit check and the component's heartbeat), so 360 calls
// a tab-hour. The site takes PRESENCE_DAILY_HEARTBEATS a day, about 16 tab-hours, which is at
// most 6,000 calls a day and 186,000 in a 31-day month: under a fifth of Free. Past that the
// heartbeat is refused and nothing is written. A tab refused on its first heartbeat stops there:
// it never subscribes to the count and never sends a goodbye, so after the cap a new visit costs
// that one refused call. A tab counted earlier sends one goodbye, so the count drops at once.
// A tab sends its next heartbeat only after the last one is answered, so a dropped connection
// cannot queue a burst; a hidden tab says goodbye and drops its count subscription.

/** How often an open, visible corner page says it is still there. */
export const PRESENCE_INTERVAL_MS = 30_000;

/** Heartbeats the whole site takes in a day (convex/limits.ts, presenceDaily). */
export const PRESENCE_DAILY_HEARTBEATS = 2_000;

/** The most tabs one corner counts; past it the page says "50+". */
export const HERE_NOW_LIMIT = 50;

/**
 * Offline tabs one sweep run clears. Each removal reads a few index ranges in the component, so
 * a run stays far below Convex's per-transaction limit; a full run schedules the next one.
 */
export const SWEEP_BATCH = 100;

/**
 * The presence room of a corner: its public slug, never a room id, a room key or a token, so
 * nothing about a storytelling room can reach the presence component.
 */
export function presenceRoom(slug: string): string {
  return `corner:${slug}`;
}

/**
 * A session id is the random UUID a tab makes for itself (crypto.randomUUID). It is the tab's
 * only secret and is never returned by any query, so only that tab can beat or leave for it.
 */
export function isSessionId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

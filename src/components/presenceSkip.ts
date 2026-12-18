/**
 * The localStorage key the live smoke suite sets so its page loads send no "here now"
 * heartbeat. Without it, every deploy's smoke run spends about 11 of the day's
 * PRESENCE_DAILY_HEARTBEATS (convex/presenceRules.ts) on test tabs.
 *
 * This saves cost; it is not a control. Any client can already skip heartbeats by never sending
 * them, and a tab that sets this key only leaves itself out of the count.
 */
export const NO_PRESENCE_KEY = "sw-no-presence";

/** Whether this browser asked to send no heartbeat. Storage that cannot be read counts as no. */
export function skipsPresence(): boolean {
  try {
    return globalThis.localStorage?.getItem(NO_PRESENCE_KEY) === "1";
  } catch {
    return false;
  }
}

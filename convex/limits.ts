// Caps on everything that costs money or could be flooded. One place, so the
// threat table in SECURITY.md can point at each limit by name.
import { DAY, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // One device may open up to 3 voice sessions in a burst, then 3 a minute.
  mintPerDevice: { kind: "token bucket", rate: 3, period: MINUTE, capacity: 3 },
  // AssemblyAI's Free plan allows 5 new streaming sessions a minute and closes
  // the 6th with code 1008, so the whole site stays one under that.
  mintGlobal: { kind: "fixed window", rate: 4, period: MINUTE },
  // A daily ceiling on paid speech, whatever the per-minute limits allow.
  mintDaily: { kind: "fixed window", rate: 300, period: DAY },
});

/** True when the SW_PAUSE switch is set: every paid call is refused. */
export function paused(): boolean {
  return process.env.SW_PAUSE === "1";
}

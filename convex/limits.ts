// Caps on everything that costs money or could be flooded. One place, so the
// threat table in SECURITY.md can point at each limit by name.
import { DAY, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

/**
 * The most accounts one pile (public, or judge) takes in a day, site-wide: the plan's daily
 * account cap. Real use is a handful of people a day at any one corner.
 */
export const ACCOUNT_DAILY_PER_PILE = 200;

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // One device may open up to 3 voice sessions in a burst, then 3 a minute.
  mintPerDevice: { kind: "token bucket", rate: 3, period: MINUTE, capacity: 3 },
  // A site-wide brake on new paid sessions. Pay as you go allows far more, but
  // every session now costs money, so the site stays at 4 a minute.
  mintGlobal: { kind: "fixed window", rate: 4, period: MINUTE },
  // A daily ceiling on paid speech, whatever the per-minute limits allow.
  mintDaily: { kind: "fixed window", rate: 300, period: DAY },
  // Room opens. The key is the device key hash, which the client chooses: this stops a
  // runaway loop or casual abuse from one browser, not someone who rotates keys. A page
  // opens one room a visit, so 10 in 10 minutes is room to spare.
  roomOpenPerDevice: { kind: "fixed window", rate: 10, period: 10 * MINUTE },
  // The backstop against rotated keys: new rooms site-wide, keyed on the room kind, so
  // public traffic cannot use up the judge door's bucket. Each room is a row and a
  // scheduled expiry. Convex mutations see no client IP, so there is no IP limit.
  roomOpenGlobal: { kind: "fixed window", rate: 60, period: MINUTE },
  // Account adds, checked in this order. A corner's public count is self-reported by
  // anonymous visitors and only rate-limited here, not verified: these caps bound how fast
  // one person can inflate it, they do not prove any account is real. Convex mutations see
  // no client IP, so there is no IP limit.
  // 1. One device may save up to 5 accounts in 10 minutes; the 6th is refused. The key is
  //    the device key hash, which the client chooses, so this stops runaway loops only.
  accountAddPerDevice: { kind: "fixed window", rate: 5, period: 10 * MINUTE },
  // 2. One corner takes 3 accounts a minute per pile, whatever the device keys: real people
  //    reach one street corner a few times a day, so this only bites a flood, and it caps
  //    how fast rotated keys can raise that corner's count. Keyed "<pile>:<corner slug>".
  accountAddPerCorner: { kind: "fixed window", rate: 3, period: MINUTE },
  // 3. The site takes ACCOUNT_DAILY_PER_PILE accounts a day per pile, the backstop for a
  //    flood spread over many corners. Keyed on the pile, so a public flood never uses up
  //    the judge rooms' bucket.
  accountDaily: { kind: "fixed window", rate: ACCOUNT_DAILY_PER_PILE, period: DAY },
});

/** The spend window: one day. SW_DAILY_USD_CAP is the most paid speech may cost in it. */
export const SPEND_PERIOD_MS = DAY;

/**
 * SW_DAILY_USD_CAP in micro-dollars, or null when it is missing or not a positive,
 * finite number. A null cap refuses every paid mint: the switch fails closed.
 */
export function dailySpendCapMicroUsd(): number | null {
  const raw = (process.env.SW_DAILY_USD_CAP ?? "").trim();
  if (raw === "") return null;
  const dollars = Number(raw);
  if (!Number.isFinite(dollars) || dollars <= 0) return null;
  return Math.floor(dollars * 1_000_000);
}

/** True when the SW_PAUSE switch is set: every paid call is refused. */
export function paused(): boolean {
  return process.env.SW_PAUSE === "1";
}

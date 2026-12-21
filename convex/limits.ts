// Caps on everything that costs money or could be flooded. One place, so the
// threat table in SECURITY.md can point at each limit by name.
import { DAY, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";
import { PRESENCE_DAILY_HEARTBEATS } from "./presenceRules";

// Not the typed env from _generated/server: the clerk loads this file in Node, where the typed
// object would keep old values (convex/clerk.ts says why).
declare const process: { env: Record<string, string | undefined> };

/**
 * The most accounts one pile (public, or judge) counts in a day, site-wide: the plan's daily
 * account cap. Real use is a handful of people a day at any one corner.
 */
export const ACCOUNT_DAILY_PER_PILE = 200;

/**
 * The most accounts one pile saves in a day without counting them (held, or kept off the
 * public corner), site-wide.
 */
export const ACCOUNT_HELD_DAILY_PER_PILE = 1000;

/** Delays between clerk attempts after a failed one. The save itself is attempt 0. */
export const CLERK_RETRY_DELAYS = [5000, 30000, 120000, 600000];
/** A pending story older than this has used every retry; the sweep tries it again. */
export const CLERK_STALE_MS = CLERK_RETRY_DELAYS.reduce((a, b) => a + b, 0) + 5 * 60_000;
/** The most stale stories one sweep retries, least-retried first. */
export const CLERK_SWEEP_BATCH = 20;
/** How often the sweep runs. */
export const CLERK_SWEEP_MINUTES = 10;

/** Text it instead: shared-line seats. The Photon project has 25; 5 stay for the judge room. */
export const PHOTON_SEATS = { public: 20, judge: 5 } as const;
/**
 * A seat no one has texted from is released after this long. Photon sends nothing to a number
 * until that person texts the line, so a seat taken with someone else's number only holds a
 * place; keeping this short keeps a flood of such seats from holding the lines for long.
 */
export const PHOTON_PENDING_MS = 30 * 60 * 1000;
/** How often the sweep runs (convex/crons.ts). */
export const PHOTON_SWEEP_MINUTES = 10;
/** Every seat is released after this long, texted or not. */
export const PHOTON_SEAT_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Held words (scrubbed) are deleted after this long without a YES. 23 hours, so the latest
 * sweep (every PHOTON_SWEEP_MINUTES) lands inside the consent line's "up to a day".
 */
export const PHOTON_HOLD_MS = 23 * 60 * 60 * 1000;
/** Most replies one thread gets in an hour: a guard against a loop with another bot. */
export const PHOTON_REPLIES_PER_HOUR = 20;
/**
 * A line saying a story saved is sent for this long after the save and not after. A send
 * already queued by then may still go out. No cap on the lines kept: a thread saves at most 5
 * stories in 10 minutes (accountAddPerDevice), so at most 10 wait at once.
 */
export const SAVED_LINE_MS = 15 * 60 * 1000;

/**
 * How much earlier than its own send time a YES must find the replies it confirms sent. Photon
 * stamps the YES and this deployment stamps our sends, so their clocks may differ a little; a
 * YES within this margin of the reply is asked again rather than taken.
 */
export const CONFIRM_MARGIN_MS = 2000;

/**
 * A YES sent twice: the second one's turn waits this long, checking every SAVE_POLL_MS, for
 * the first one's save to finish (Photon cancels the first turn, so its reply never goes out).
 */
export const SAVE_WAIT_MS = 20_000;
export const SAVE_POLL_MS = 1000;
/** A save still marked running after this is from a turn that died: no YES waits for it. */
export const SAVING_STALE_MS = 2 * 60_000;
/**
 * How many times Photon may refuse the line saying a held story ran out before the thread stops
 * sending it. The line goes out past the hourly reply budget, so this is what bounds it: with
 * every send refused, it is queued at most this many times, whatever the person sends. A send a
 * newer message cancelled is not counted: each of those took a new message from the person.
 */
export const LOST_LINE_REFUSALS = 3;
/** Most voice notes one thread gets heard in an hour. */
export const PHOTON_VOICE_PER_HOUR = 6;
/** Most voice notes heard in a day, site-wide, whatever the spend cap still allows. */
export const PHOTON_VOICE_DAILY = 200;
/** Only this much of a voice note is sent to be heard, and so the most one can cost. */
export const PHOTON_VOICE_MAX_MS = 2 * 60 * 1000;

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // Anonymous browser timings, site-wide. Drop excess samples without blocking speech.
  timingGlobal: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 30 },
  // All public data routes share one window. The health probe stays independent.
  publicApi: { kind: "fixed window", rate: 600, period: MINUTE },
  clerkApi: { kind: "fixed window", rate: 60, period: MINUTE },
  // AR model downloads, site-wide. Each answer is megabytes, so they have their own window
  // and a flood of them cannot lock out the public data routes.
  models: { kind: "fixed window", rate: 60, period: MINUTE },
  clerkDemo: { kind: "fixed window", rate: 10, period: MINUTE },
  // One device may open up to 3 voice sessions in a burst, then 3 a minute.
  mintPerDevice: { kind: "token bucket", rate: 3, period: MINUTE, capacity: 3 },
  // A site-wide brake on new paid sessions. Pay as you go allows far more, but
  // every session now costs money, so the site stays at 4 a minute.
  mintGlobal: { kind: "fixed window", rate: 4, period: MINUTE },
  // A daily ceiling on paid speech, whatever the per-minute limits allow.
  mintDaily: { kind: "fixed window", rate: 300, period: DAY },
  // The model street check (convex/gateway.ts), off unless SW_GATEWAY=1. One check per
  // spoken turn: a device may ask 6 in a burst, then 6 a minute. Site-wide it stays under
  // the Gateway's 30 requests a minute per model, and under 1000 a day. Each check is also
  // charged the worst case of its own request against spendDaily (requestWorstCaseMicroUsd).
  gatewayPerDevice: { kind: "token bucket", rate: 6, period: MINUTE, capacity: 6 },
  gatewayGlobal: { kind: "fixed window", rate: 25, period: MINUTE },
  gatewayDaily: { kind: "fixed window", rate: 1000, period: DAY },
  // Room opens. The key is the device key hash, which the client chooses: this stops a
  // runaway loop or casual abuse from one browser, not someone who rotates keys. A page
  // opens one room a visit, so 10 in 10 minutes is room to spare.
  roomOpenPerDevice: { kind: "fixed window", rate: 10, period: 10 * MINUTE },
  // The backstop against rotated keys: new rooms site-wide, keyed on the room kind. Each
  // room is a row and a scheduled expiry. The judge door is a public path with no login, so
  // anyone can open a judge room: the separate judge bucket keeps public-room traffic from
  // using it up, but it does not keep out anonymous callers who open judge rooms. A flood
  // of judge rooms can make the next judge room wait up to a minute (BUSY). Convex
  // mutations see no client IP, so there is no IP limit.
  roomOpenGlobal: { kind: "fixed window", rate: 60, period: MINUTE },
  // Account adds, checked in this order. A corner's count is self-reported by anonymous
  // visitors and only rate-limited here, not verified: these caps bound how fast one person
  // can inflate it, they do not prove any account is real. Convex mutations see no client
  // IP, so there is no IP limit.
  // 1. One device may save up to 5 accounts in 10 minutes; the 6th is refused (SLOW_DOWN).
  //    The key is the device key hash, which the client chooses, so this stops runaway loops
  //    only.
  accountAddPerDevice: { kind: "fixed window", rate: 5, period: 10 * MINUTE },
  // 2 and 3 are shared by everyone in a pile, so they never refuse: one person rotating keys
  // could fill them and lock out every real person. Over either cap the account is still
  // saved and its arrow still lands, but it is held (status "held"): never published, never
  // in the count, never in accounts.matches. Only an account that counts takes a place.
  // 2. One corner counts 3 accounts a minute per pile, whatever the device keys: real people
  //    reach one street corner a few times a day, so this only bites a flood, and it caps
  //    how fast rotated keys can raise that corner's count. Keyed "<pile>:<corner slug>".
  accountAddPerCorner: { kind: "fixed window", rate: 3, period: MINUTE },
  // 3. The site counts ACCOUNT_DAILY_PER_PILE accounts a day per pile, the backstop for a
  //    flood spread over many corners. Keyed on the pile, so public-room traffic never fills
  //    the judge pile's caps. Anyone can open a judge room (no login), so this does not keep
  //    anonymous callers out of the judge pile; holding, not refusing, is what keeps a flood
  //    of judge rooms from refusing a judge.
  accountDaily: { kind: "fixed window", rate: ACCOUNT_DAILY_PER_PILE, period: DAY },
  // 4. Accounts saved without counting (held, or kept off the public corner) are written
  //    whatever the device keys, so rotated keys could grow storage without bound. The site
  //    saves ACCOUNT_HELD_DAILY_PER_PILE of them a day per pile, keyed on the pile; past it
  //    the add is refused with BUSY and nothing is written. This keeps storage bounded, at
  //    the cost of refusing uncounted accounts, a real person's included, during a flood.
  //    Counted accounts never use this cap.
  accountHeldDaily: { kind: "fixed window", rate: ACCOUNT_HELD_DAILY_PER_PILE, period: DAY },
  // Text it instead (convex/photonSeats.ts). The key is the device key hash, which the client
  // chooses, so the per-device limit stops runaway loops only; the daily window and the seat
  // cap (PHOTON_SEATS) are the backstop. Convex actions see no client IP, so there is no IP
  // limit, and a phone number is never a key. The daily window is keyed by room, so using up
  // the public one leaves the judge room's.
  photonOptInPerDevice: { kind: "fixed window", rate: 3, period: 60 * MINUTE },
  photonOptInDaily: { kind: "fixed window", rate: 40, period: DAY },
  // Replies per thread, keyed on the Photon space id (PHOTON_REPLIES_PER_HOUR).
  photonReplies: { kind: "fixed window", rate: PHOTON_REPLIES_PER_HOUR, period: 60 * MINUTE },
  // Voice notes sent to AssemblyAI (convex/photonVoice.ts): per thread, keyed on the space id,
  // and site-wide. Each is also charged its worst case against spendDaily, the same daily cap
  // as streaming voice.
  photonVoicePerThread: { kind: "fixed window", rate: PHOTON_VOICE_PER_HOUR, period: 60 * MINUTE },
  photonVoiceDaily: { kind: "fixed window", rate: PHOTON_VOICE_DAILY, period: DAY },
  // "N here now" heartbeats, site-wide (convex/presenceRules.ts has the budget). Past it the
  // heartbeat is refused before the component writes anything, and the page hides the count.
  presenceDaily: { kind: "fixed window", rate: PRESENCE_DAILY_HEARTBEATS, period: DAY },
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

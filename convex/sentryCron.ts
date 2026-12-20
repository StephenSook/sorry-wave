// Sentry cron check-ins for the clerk sweep and the crash-record refresh, over Sentry's HTTP
// check-in API. The first check-in of a run carries the monitor's schedule, so Sentry creates or
// updates the monitor from this file. Reads SENTRY_DSN; without it the sweep still runs and
// nothing is sent. A check-in never stops the sweep: its failures are logged, not thrown.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { CLERK_SWEEP_MINUTES } from "./limits";

// The browser typecheck reaches this file through convex/_generated/api and
// has no Node types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

export const CLERK_SWEEP_MONITOR = "clerk-sweep";
export const CHECK_IN_TIMEOUT_MS = 5_000;

/** The monitor as code: Sentry upserts it from each run's first check-in. */
export const CLERK_SWEEP_MONITOR_CONFIG = {
  schedule: { type: "interval", value: CLERK_SWEEP_MINUTES, unit: "minute" },
  checkin_margin: 5,
  max_runtime: 5,
  timezone: "UTC",
} as const;

/** A monitor's schedule as Sentry's check-in API takes it. */
export type MonitorConfig = {
  readonly schedule:
    | { readonly type: "interval"; readonly value: number; readonly unit: "minute" }
    | { readonly type: "crontab"; readonly value: string };
  readonly checkin_margin: number;
  readonly max_runtime: number;
  readonly timezone: "UTC";
};

export type CheckInStatus = "in_progress" | "ok" | "error";

/**
 * The HTTP check-in URL for a monitor, or null when the DSN is missing or not of the form
 * https://<public key>@<ingest host>/<project id>.
 */
export function checkInUrl(dsn: string | undefined, slug: string): string | null {
  const raw = (dsn ?? "").trim();
  if (raw === "") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const projectId = url.pathname.replace(/^\/+|\/+$/g, "");
  if (url.protocol !== "https:" || url.username === "" || !/^\d+$/.test(projectId)) return null;
  return `https://${url.host}/api/${projectId}/cron/${encodeURIComponent(slug)}/${encodeURIComponent(url.username)}/`;
}

/**
 * Sends one check-in and returns whether Sentry accepted it; never throws. A run's first carries
 * the monitor's config and logs its random id, to match the run to the check-in Sentry stored.
 */
export async function sendCheckIn(
  url: string,
  checkInId: string,
  status: CheckInStatus,
  config: MonitorConfig = CLERK_SWEEP_MONITOR_CONFIG,
): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CHECK_IN_TIMEOUT_MS);
  try {
    // In the body, never the query: Sentry reads only the body of a JSON check-in.
    const checkIn = { check_in_id: checkInId, status };
    const body = status === "in_progress" ? { ...checkIn, monitor_config: config } : checkIn;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    if (!response.ok) console.error(`sentryCron: ${status} check-in got HTTP ${response.status}`);
    else if (status === "in_progress") console.log(`sentryCron: check-in ${checkInId}`);
    return response.ok;
  } catch (error) {
    const kind = error instanceof Error ? error.name : "unknown";
    logFailure(`sentryCron: ${status} check-in did not complete (${kind})`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs a job between two check-ins that share one id: in_progress before, then ok, or
 * error and the job's own error rethrown. With no URL it only runs the job.
 */
export async function withCheckIns<T>(
  url: string | null,
  run: () => Promise<T>,
  config: MonitorConfig = CLERK_SWEEP_MONITOR_CONFIG,
): Promise<T> {
  if (url === null) return run();
  const checkInId = crypto.randomUUID();
  await sendCheckIn(url, checkInId, "in_progress", config);
  let result: T;
  try {
    result = await run();
  } catch (error) {
    await sendCheckIn(url, checkInId, "error", config);
    throw error;
  }
  await sendCheckIn(url, checkInId, "ok", config);
  return result;
}

/** Logs a failed check-in. If that fails too, there is nowhere left to say so. */
function logFailure(line: string): void {
  try {
    console.error(line);
  } catch {
    // Dropped, so that a check-in never stops the job.
  }
}

/** The cron's entry point: the clerk sweep, watched by the clerk-sweep monitor. */
export const clerkSweep = internalAction({
  args: {},
  returns: v.number(),
  handler: async (ctx): Promise<number> =>
    withCheckIns(checkInUrl(process.env.SENTRY_DSN, CLERK_SWEEP_MONITOR), () =>
      ctx.runMutation(internal.clerkData.sweepPending, {}),
    ),
});

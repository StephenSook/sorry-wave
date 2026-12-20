// The daily crash-record refresh (docs/RECORDS-REFRESH.md). For the two Socrata corners
// (Chicago, New York) it reads the city's open crash data, as the bake does, and inserts each
// record that is not on file yet: it never changes or hides a record on file. Georgia is
// updated by hand and never read. Each run sends check-ins to the Sentry monitor
// corner-records-refresh, which is disabled; e2e-live/refresh.spec.ts is what notices a job that
// stops (docs/monitors.md). No app token and no account: when a city's site throttles a run, the
// run fails with that reason and waits for the next day.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import chicagoCorner from "../data/corners/chi-halsted-roosevelt.json";
import nycCorner from "../data/corners/nyc-atlantic-flatbush.json";
import { MAX_KEYS_PER_LOOKUP, MAX_RECORDS_PER_CALL } from "./seed";
import { checkInUrl, withCheckIns, type MonitorConfig } from "./sentryCron";
import {
  ADAPTERS,
  buildRecords,
  GOV_PACE_MS,
  isoUtc,
  keysWithin,
  SERVER_RADIUS_M,
  type Adapter,
  type Row,
} from "./socrataParse";

// The browser typecheck reaches this file through convex/_generated/api and has no Node
// types, so the one global used here is declared locally.
declare const process: { env: Record<string, string | undefined> };

export const RECORDS_REFRESH_MONITOR = "corner-records-refresh";
export const REFRESH_HOUR_UTC = 10;
export const REFRESH_MINUTE_UTC = 37;

/** The monitor as code: a daily crontab at the cron's own time. */
export const RECORDS_REFRESH_MONITOR_CONFIG: MonitorConfig = {
  schedule: { type: "crontab", value: `${REFRESH_MINUTE_UTC} ${REFRESH_HOUR_UTC} * * *` },
  checkin_margin: 30,
  max_runtime: 15,
  timezone: "UTC",
};

/** The only reasons a failed run ever shows. Any other failure is stored with no reason. */
export const REASONS = {
  throttled: "The city's data site asked us to slow down.",
  down: "The city's data site did not answer.",
  columns: "The city changed its data columns.",
} as const;

/** A failure from a city's data site; `reason` is set only when the response says what it is. */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly reason?: (typeof REASONS)[keyof typeof REASONS],
  ) {
    super(message);
  }
}

/** The bake's page size (snapshot_lib.soda_get_all). */
const PAGE = 5000;
/**
 * Most pages one pull may take (50,000 rows). A 60 m circle holds under 1,000 crash rows today,
 * so a pull that reaches this is a site that ignores $offset; the run stops instead of asking
 * again and again.
 */
export const MAX_PAGES = 10;
/**
 * How long one request may take, its body included. A city that accepts a request and never
 * answers fails its own corner; it never keeps the next one waiting.
 */
export const REQUEST_TIMEOUT_MS = 60_000;
const USER_AGENT = "sorry-wave-records-refresh/1.0 (public open data)";

const CENTERS: Readonly<Record<Adapter["slug"], { lat: number; lon: number }>> = {
  "chi-halsted-roosevelt": chicagoCorner.center,
  "nyc-atlantic-flatbush": nycCorner.center,
};

type Usage = {
  documentsRead: number;
  bytesRead: number;
  documentsWritten: number;
  bytesWritten: number;
};
const zero = (): Usage => ({
  documentsRead: 0,
  bytesRead: 0,
  documentsWritten: 0,
  bytesWritten: 0,
});
function addUsage(total: Usage, part: Usage) {
  total.documentsRead += part.documentsRead;
  total.bytesRead += part.bytesRead;
  total.documentsWritten += part.documentsWritten;
  total.bytesWritten += part.bytesWritten;
}

/**
 * Requests to a city's site: at most one every `paceMs` per host, each with `timeoutMs` to
 * answer, and one retry on 5xx.
 */
function sourceClient({ paceMs, timeoutMs }: Limits) {
  const last = new Map<string, number>();
  let requests = 0;
  async function pace(host: string) {
    const wait = (last.get(host) ?? -Infinity) + paceMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last.set(host, Date.now());
  }
  async function once(url: string) {
    const { host } = new URL(url);
    await pace(host);
    requests++;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: abort.signal,
      });
      // The body is read inside the time limit too: a site can stop halfway through it.
      return { status: response.status, ok: response.ok, text: await response.text() };
    } catch (error) {
      if (!abort.signal.aborted) throw error;
      throw new SourceError(`${host} did not answer within ${timeoutMs} ms`, REASONS.down);
    } finally {
      clearTimeout(timer);
    }
  }
  async function get(base: string, params: Record<string, string>): Promise<Row[]> {
    const url = `${base}?${new URLSearchParams(params)}`;
    let response = await once(url);
    if (response.status >= 500) response = await once(url);
    if (response.ok) {
      const body: unknown = JSON.parse(response.text);
      if (!Array.isArray(body) || !body.every((r) => r !== null && typeof r === "object")) {
        throw new SourceError(`${base} did not answer with a list of rows`);
      }
      return body as Row[];
    }
    const text = response.text.slice(0, 2000);
    const status = response.status;
    if (status === 429 || (status === 403 && /throttl|rate.?limit|too many/i.test(text))) {
      throw new SourceError(`${base} answered HTTP ${status}`, REASONS.throttled);
    }
    if (status >= 500) throw new SourceError(`${base} answered HTTP ${status}`, REASONS.down);
    if (status === 400 && /no such column|column.*(?:not found|does not exist)/i.test(text)) {
      throw new SourceError(`${base} answered HTTP 400 about a column`, REASONS.columns);
    }
    throw new SourceError(`${base} answered HTTP ${status}`);
  }
  async function getAll(base: string, params: Record<string, string>): Promise<Row[]> {
    const rows: Row[] = [];
    let previous: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const offset = page * PAGE;
      const batch = await get(base, { ...params, $limit: String(PAGE), $offset: String(offset) });
      // A full page that starts with the same row as the one before: $offset was ignored.
      const first = batch.length > 0 ? JSON.stringify(batch[0]) : undefined;
      if (first !== undefined && first === previous) {
        throw new SourceError(`${base} answered offset ${offset} with the page before it`);
      }
      previous = first;
      rows.push(...batch);
      if (batch.length < PAGE) return rows;
    }
    throw new SourceError(`${base} still had rows after ${MAX_PAGES} pages`);
  }
  return { getAll, requests: () => requests };
}

function quoteSoql(value: string): string {
  if (value.includes("'")) throw new SourceError(`refusing to quote key ${value}`);
  return `'${value}'`;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type Limits = { paceMs: number; timeoutMs: number };
/** What a corner's run did so far, kept when the run fails. */
type Progress = { inserted: number; requests: () => number; snapshotSha256?: string };

type CornerResult = {
  slug: string;
  ok: boolean;
  /** Crash keys within 40 m that the run looked up. */
  looked: number;
  inserted: number;
  /** New crashes with no vehicle rows yet: not inserted, asked for again on the next run. */
  waiting: number;
  requests: number;
  usage: Usage;
  reason?: string;
};

/** One corner: read the circle, look the keys up, read new keys' vehicles, insert. */
async function refreshOne(
  ctx: ActionCtx,
  ad: Adapter,
  at: string,
  atMs: number,
  limits: Limits,
  progress: Progress,
): Promise<CornerResult & { snapshotSha256: string }> {
  const usage = zero();
  const client = sourceClient(limits);
  progress.requests = client.requests;
  const start = await ctx.runQuery(internal.seed.refreshOnFile, { slug: ad.slug, sourceKeys: [] });
  addUsage(usage, start.usage);
  progress.snapshotSha256 = start.snapshotSha256;
  const corner = { center: CENTERS[ad.slug], legs: start.legs };
  const { lat, lon } = corner.center;

  const crashes = await client.getAll(ad.crashBase, {
    $select: ad.crashSelect.join(","),
    $where: `within_circle(location, ${lat}, ${lon}, ${SERVER_RADIUS_M})`,
    $order: ad.key,
  });
  if (crashes.length === 0) throw new SourceError(`${ad.slug}: the crash pull returned no rows`);
  const keys = keysWithin(ad, corner, crashes);

  const onFile = new Set<string>();
  let hidden = 0;
  for (const part of chunks(keys, MAX_KEYS_PER_LOOKUP)) {
    const found = await ctx.runQuery(internal.seed.refreshOnFile, {
      slug: ad.slug,
      sourceKeys: part,
    });
    addUsage(usage, found.usage);
    if (found.snapshotSha256 !== start.snapshotSha256) {
      throw new Error(`${ad.slug} moved to another snapshot during the run`);
    }
    for (const key of found.onFile) onFile.add(key);
    hidden += found.hidden;
  }
  // A city that answers with only part of its table (a reload, say) has not been checked. It may
  // drop a few records it once listed, never most of them.
  if (start.shown !== undefined && onFile.size * 2 < start.shown) {
    throw new SourceError(
      `${ad.slug}: the pull lists ${onFile.size} of the ${start.shown} records on file`,
    );
  }
  const fresh = new Set(keys.filter((k) => !onFile.has(k)));

  const vehicles: Row[] = [];
  for (const part of chunks([...fresh], ad.idChunk)) {
    vehicles.push(
      ...(await client.getAll(ad.vehBase, {
        $select: ad.vehSelect.join(","),
        $where: `${ad.key} in (${part.map(quoteSoql).join(",")})`,
        $order: ad.vehOrder,
      })),
    );
  }
  // Every crash row goes through the bake's build, so its checks (a key twice, a vehicle id
  // twice) cover the whole pull; only the records of new keys are sent.
  const { records } = buildRecords(ad, corner, crashes, vehicles, atMs);
  // As the bake refuses an empty snapshot (arrow_bake.py), a pull with no usable crash within
  // 40 m (no coordinates, all outside, all dated later) is a failure, never a good check.
  if (records.length === 0) throw new SourceError(`${ad.slug}: no usable crash within 40 m`);
  // The crash and vehicle tables update apart, so a new crash can come before its vehicles.
  // A record is never changed once inserted, so a new crash with no vehicle on it yet waits for a
  // later run. (One with only some of its vehicles filed goes in with those; see the design.) A pedestrian's row is not a vehicle: the build drops it. Every record of both
  // bakes has a vehicle.
  const newRecords = records.filter((r) => fresh.has(r.sourceKey));
  const toInsert = newRecords.filter((r) => r.vehicles.length > 0);

  for (const batch of chunks(toInsert, MAX_RECORDS_PER_CALL)) {
    const r = await ctx.runMutation(internal.seed.refreshRecords, {
      slug: ad.slug,
      snapshotSha256: start.snapshotSha256,
      at,
      records: batch,
    });
    addUsage(usage, r.usage);
    progress.inserted += r.inserted;
  }
  // The refresh only inserts, so it cannot show a hidden record again. Passing over it without a
  // word would leave the count short for good: the check fails until a new bake holds the record.
  if (hidden > 0) {
    throw new Error(`${hidden} record(s) the source lists are hidden on file; bake and seed again`);
  }
  return {
    slug: ad.slug,
    ok: true,
    looked: keys.length,
    inserted: progress.inserted,
    waiting: newRecords.length - toInsert.length,
    requests: client.requests(),
    usage,
    snapshotSha256: start.snapshotSha256,
  };
}

const usageValidator = v.object({
  documentsRead: v.number(),
  bytesRead: v.number(),
  documentsWritten: v.number(),
  bytesWritten: v.number(),
});
const resultValidator = v.object({
  slug: v.string(),
  ok: v.boolean(),
  looked: v.number(),
  inserted: v.number(),
  waiting: v.number(),
  requests: v.number(),
  usage: usageValidator,
  reason: v.optional(v.string()),
});

/** Every Socrata corner, one after another; a corner that fails never stops the next. */
async function refreshAll(ctx: ActionCtx, limits: Limits): Promise<CornerResult[]> {
  const atMs = Math.floor(Date.now() / 1000) * 1000;
  const at = isoUtc(atMs);
  const results: CornerResult[] = [];
  for (const ad of Object.values(ADAPTERS)) {
    // What a failed corner did before it failed: earlier batches stay inserted.
    const progress: Progress = { inserted: 0, requests: () => 0 };
    try {
      const { snapshotSha256, ...result } = await refreshOne(ctx, ad, at, atMs, limits, progress);
      const saved = await ctx.runMutation(internal.seed.refreshChecked, {
        slug: ad.slug,
        snapshotSha256,
        at,
        ok: true,
      });
      if (saved === "skipped") {
        throw new Error(`${ad.slug} moved to another snapshot before its check was saved`);
      }
      results.push(result);
    } catch (error) {
      const reason = error instanceof SourceError ? error.reason : undefined;
      // With the snapshot the run read, so a corner that moved to a new bake is not marked.
      await ctx.runMutation(internal.seed.refreshChecked, {
        slug: ad.slug,
        ...(progress.snapshotSha256 === undefined
          ? {}
          : { snapshotSha256: progress.snapshotSha256 }),
        at,
        ok: false,
        ...(reason === undefined ? {} : { reason }),
      });
      const message = error instanceof Error ? error.message : "unknown error";
      console.error(`recordsRefresh: ${ad.slug} failed: ${message}`);
      results.push({
        slug: ad.slug,
        ok: false,
        looked: 0,
        inserted: progress.inserted,
        waiting: 0,
        requests: progress.requests(),
        usage: zero(),
        ...(reason === undefined ? {} : { reason }),
      });
    }
  }
  // Counts only: no record's contents. The usage totals are Convex's own per-transaction
  // counters (ctx.meta.getTransactionMetrics), summed over the run's queries and mutations.
  console.log(`recordsRefresh: ${JSON.stringify(results)}`);
  return results;
}

/**
 * True on a local backend (`npm run dev:backend`, the e2e and CI runs), which runs the crons too.
 * Convex sets CONVEX_CLOUD_URL on every deployment.
 */
export function isLocalDeployment(url = process.env.CONVEX_CLOUD_URL): boolean {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/.test(
    url ?? "",
  );
}

/**
 * The cron's entry point. Its check-ins on corner-records-refresh say ok when every corner
 * checked, error (and this action fails) when any corner failed. On a local backend the cron
 * reads nothing, so e2e and CI runs never ask the city sites and their counts stay the bake's;
 * `local: true` runs it there by hand (how docs/RECORDS-REFRESH.md measured it). `paceMs` and
 * `timeoutMs` are for tests only.
 */
export const run = internalAction({
  args: {
    paceMs: v.optional(v.number()),
    timeoutMs: v.optional(v.number()),
    local: v.optional(v.boolean()),
  },
  returns: v.array(resultValidator),
  handler: async (ctx, args): Promise<CornerResult[]> => {
    if (isLocalDeployment() && args.local !== true) {
      console.log("recordsRefresh: a local backend; nothing read (run with local: true to read)");
      return [];
    }
    return await withCheckIns(
      checkInUrl(process.env.SENTRY_DSN, RECORDS_REFRESH_MONITOR),
      async () => {
        const results = await refreshAll(ctx, {
          paceMs: args.paceMs ?? GOV_PACE_MS,
          timeoutMs: args.timeoutMs ?? REQUEST_TIMEOUT_MS,
        });
        const failed = results.filter((r) => !r.ok).map((r) => r.slug);
        if (failed.length > 0) {
          throw new Error(`recordsRefresh: ${failed.join(", ")} failed`);
        }
        return results;
      },
      RECORDS_REFRESH_MONITOR_CONFIG,
    );
  },
});

// The daily crash-record refresh (docs/RECORDS-REFRESH.md). For the two Socrata corners
// (Chicago, New York) it reads the city's open crash data, as the bake does, and inserts each
// record that is not on file yet: it never changes or hides a record on file. Georgia is
// updated by hand and never read. Each run reports to the Sentry monitor
// corner-records-refresh. No app token and no account: when a city's site throttles a run, the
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

/** One request to a city's site, at most one every `paceMs` per host, with one retry on 5xx. */
function sourceClient(paceMs: number) {
  const last = new Map<string, number>();
  let requests = 0;
  async function pace(host: string) {
    const wait = (last.get(host) ?? -Infinity) + paceMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last.set(host, Date.now());
  }
  async function once(url: string) {
    await pace(new URL(url).host);
    requests++;
    return await fetch(url, { headers: { accept: "application/json", "user-agent": USER_AGENT } });
  }
  async function get(base: string, params: Record<string, string>): Promise<Row[]> {
    const url = `${base}?${new URLSearchParams(params)}`;
    let response = await once(url);
    if (response.status >= 500) response = await once(url);
    if (response.ok) {
      const body: unknown = await response.json();
      if (!Array.isArray(body) || !body.every((r) => r !== null && typeof r === "object")) {
        throw new SourceError(`${base} did not answer with a list of rows`);
      }
      return body as Row[];
    }
    const text = (await response.text()).slice(0, 2000);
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
    for (let offset = 0; ; offset += PAGE) {
      const batch = await get(base, { ...params, $limit: String(PAGE), $offset: String(offset) });
      rows.push(...batch);
      if (batch.length < PAGE) return rows;
    }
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

type CornerResult = {
  slug: string;
  ok: boolean;
  /** Crash keys within 40 m that the run looked up. */
  looked: number;
  inserted: number;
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
  paceMs: number,
): Promise<CornerResult & { snapshotSha256: string }> {
  const usage = zero();
  const client = sourceClient(paceMs);
  const start = await ctx.runQuery(internal.seed.refreshOnFile, { slug: ad.slug, sourceKeys: [] });
  addUsage(usage, start.usage);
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
  const toInsert = records.filter((r) => fresh.has(r.sourceKey));

  let inserted = 0;
  for (const batch of chunks(toInsert, MAX_RECORDS_PER_CALL)) {
    const r = await ctx.runMutation(internal.seed.refreshRecords, {
      slug: ad.slug,
      snapshotSha256: start.snapshotSha256,
      at,
      records: batch,
    });
    addUsage(usage, r.usage);
    inserted += r.inserted;
  }
  return {
    slug: ad.slug,
    ok: true,
    looked: keys.length,
    inserted,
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
  requests: v.number(),
  usage: usageValidator,
  reason: v.optional(v.string()),
});

/** Every Socrata corner, one after another; a corner that fails never stops the next. */
async function refreshAll(ctx: ActionCtx, paceMs: number): Promise<CornerResult[]> {
  const atMs = Math.floor(Date.now() / 1000) * 1000;
  const at = isoUtc(atMs);
  const results: CornerResult[] = [];
  for (const ad of Object.values(ADAPTERS)) {
    try {
      const { snapshotSha256, ...result } = await refreshOne(ctx, ad, at, atMs, paceMs);
      await ctx.runMutation(internal.seed.refreshChecked, {
        slug: ad.slug,
        snapshotSha256,
        at,
        ok: true,
      });
      results.push(result);
    } catch (error) {
      const reason = error instanceof SourceError ? error.reason : undefined;
      await ctx.runMutation(internal.seed.refreshChecked, {
        slug: ad.slug,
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
        inserted: 0,
        requests: 0,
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
 * The cron's entry point, watched by the corner-records-refresh monitor: ok when every corner
 * checked, error (and this action fails) when any corner failed. `paceMs` is for tests only.
 */
export const run = internalAction({
  args: { paceMs: v.optional(v.number()) },
  returns: v.array(resultValidator),
  handler: async (ctx, args): Promise<CornerResult[]> =>
    withCheckIns(
      checkInUrl(process.env.SENTRY_DSN, RECORDS_REFRESH_MONITOR),
      async () => {
        const results = await refreshAll(ctx, args.paceMs ?? GOV_PACE_MS);
        const failed = results.filter((r) => !r.ok).map((r) => r.slug);
        if (failed.length > 0) {
          throw new Error(`recordsRefresh: ${failed.join(", ")} failed`);
        }
        return results;
      },
      RECORDS_REFRESH_MONITOR_CONFIG,
    ),
});

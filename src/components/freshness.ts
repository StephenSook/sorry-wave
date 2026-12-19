// The day a corner's crash count was on file, and the Proof page's line on how fresh it is.
// Pure functions; the components only lay them out. docs/RECORDS-REFRESH.md has the rules.

/**
 * A corner's dates as the client gets them: its bake, the daily refresh's last good check, and
 * the refresh's last insert.
 */
export interface AsOfInput {
  /** The bake's retrieval time, ISO 8601; null or absent when unknown. */
  retrievedAt?: string | null;
  /** The daily refresh's last good check, ISO 8601; null or absent before the first. */
  checkedAt?: string | null;
  /**
   * The daily refresh's last insert, ISO 8601, written with the records it inserted: it dates a
   * count that changed in a run that stopped before its check was written.
   */
  changedAt?: string | null;
}

/** A check this recent is fresh. Only Chicago and New York are checked. */
export const FRESH_MS = 48 * 60 * 60 * 1000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The time one corner's count was on file: the latest of the bake, the last good check and the
 * last change to the shown records (an insert or a re-seed). The count holds until the next
 * check, insert or seed, so the latest one dates it. Undefined when none is known.
 */
export function countAsOf({ retrievedAt, checkedAt, changedAt }: AsOfInput): string | undefined {
  const times = [retrievedAt, checkedAt, changedAt].filter(
    (t): t is string => typeof t === "string" && !Number.isNaN(Date.parse(t)),
  );
  if (!times.length) return undefined;
  return times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

/**
 * The time a total across corners was on file: the oldest of its corners' times, so no corner in
 * it is older than the date beside it. A later one would date Georgia's records, updated by
 * hand, or a city whose check is failing, by another city's check. Undefined when there are no
 * corners, or when any corner's time is unknown.
 */
export function totalAsOf(corners: readonly AsOfInput[]): string | undefined {
  const times = corners.map(countAsOf);
  if (!times.length || !times.every((t) => t !== undefined)) return undefined;
  return times.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
}

/** The UTC calendar day of an ISO time or day, as 2026-12-16. */
export function isoDay(iso: string): string {
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(time)) throw new Error(`not a date: ${iso}`);
  return new Date(time).toISOString().slice(0, 10);
}

/** The UTC calendar day of an ISO time or day, as Dec 16, 2026. */
export function dayLabel(iso: string): string {
  const [year, month, day] = isoDay(iso).split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/** "384 crashes on file", then " as of Dec 16, 2026" when the day is known. */
export function onFile(n: number, asOf: string | undefined): string {
  const crashes = `${n} ${n === 1 ? "crash" : "crashes"} on file`;
  return asOf === undefined ? crashes : `${crashes} as of ${dayLabel(asOf)}`;
}

export interface FreshnessInput extends AsOfInput {
  /** Whether the daily refresh checks this corner. Every corner it does not check is Georgia's. */
  refreshed: boolean;
  /** The last record day on file, ISO 8601. */
  windowEnd: string;
  /** Why the last check failed, only when the source said. */
  failureReason?: string | null;
}

/**
 * The Proof page's line for one corner, judged against the browser's clock `nowMs`:
 * - Georgia, never checked: its bake's own dates and "Updated by hand."
 * - Checked in the last 48 hours: "Crash records through <windowEnd>. Checked <day>."
 * - Otherwise: "Not updated since <day>." and the failure's reason, if the source gave one.
 */
export function freshnessLine(c: FreshnessInput, nowMs: number): string {
  if (!c.refreshed) {
    const downloaded = c.retrievedAt ? `, downloaded ${isoDay(c.retrievedAt)}` : "";
    return `Georgia DOT crash data through ${c.windowEnd}${downloaded}. Updated by hand.`;
  }
  const checked = c.checkedAt ? Date.parse(c.checkedAt) : Number.NaN;
  if (c.checkedAt && !Number.isNaN(checked) && nowMs - checked <= FRESH_MS) {
    return `Crash records through ${c.windowEnd}. Checked ${isoDay(c.checkedAt)}.`;
  }
  const since = countAsOf(c);
  const stale = since === undefined ? "Not updated yet." : `Not updated since ${isoDay(since)}.`;
  return c.failureReason ? `${stale} ${c.failureReason}` : stale;
}

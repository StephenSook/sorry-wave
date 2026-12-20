// The words and numbers of a corner's headline: the count line, the legend bins for piles
// of records, and percentages that can never show NaN or divide by zero. Pure functions;
// the components only lay them out.

import { onFile } from "./freshness";

/** The legend under the drawing, the same on every corner. */
export const MARK_LEGEND = "Each mark groups nearby crashes. The number is how many.";
/** In the legend's place when a corner's rows are counted but hidden from the map. */
export const HIDDEN_ROWS_LINE = "Counted, not drawn on this map.";
/**
 * For a corner whose file has no turn data, once other corners show movement. It speaks of the
 * file only, never of what a source records in general.
 */
export const NO_TURNS_NOTE = "This file has no turn data.";
export const ILLUSTRATION_LINE =
  "Illustration only. Not a police report. Call 911 in an emergency.";

export interface CountInput {
  recordsTotal: number;
  radiusM: number;
  /** First and last record dates of the snapshot, ISO 8601. */
  windowStart: string;
  windowEnd: string;
  /** Published accounts in the public pile. Judge-room accounts never count here. */
  neighboursPublic: number;
  /** When the count was on file (freshness.ts countAsOf); the line names the day. */
  asOf?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function wholeAtLeast(n: number, min: number, what: string): number {
  if (!Number.isInteger(n) || n < min) throw new Error(`${what} must be a whole number >= ${min}`);
  return n;
}

/**
 * "Dec 2026" for an ISO date, read in UTC so the month never shifts by time zone. Refuses a day
 * the calendar does not have, such as 31 February, which Date would roll into March.
 */
export function monthYear(iso: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const date = new Date(day ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime()) || (day && date.toISOString().slice(0, 10) !== iso)) {
    throw new Error(`not a date: ${iso}`);
  }
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The first sentence of countLine. The phone apps show it too, so its words are also in
 * data/native-contract/freshness.json (convex/nativeFreshness.test.ts).
 */
export function recordsLine(input: Omit<CountInput, "neighboursPublic">): string {
  const records = wholeAtLeast(input.recordsTotal, 0, "recordsTotal");
  const radius = wholeAtLeast(input.radiusM, 1, "radiusM");
  const window = `${monthYear(input.windowStart)} to ${monthYear(input.windowEnd)}`;
  const counted = onFile(records, input.asOf);
  return `${counted}${input.asOf === undefined ? "" : ","} within ${radius} m, ${window}.`;
}

/**
 * "384 crashes on file as of Dec 19, 2026, within 40 m, Aug 2015 to Dec 2026. 7 near-miss
 * reports from people." Without `asOf`, the first sentence has no day and no comma before
 * "within".
 * With none yet, the second sentence is "0 near-miss reports from people yet." The number
 * counts published reports, not distinct people.
 */
export function countLine(input: CountInput): string {
  const first = recordsLine(input);
  const neighbours = wholeAtLeast(input.neighboursPublic, 0, "neighboursPublic");
  const second =
    neighbours === 0
      ? "0 near-miss reports from people yet."
      : `${plural(neighbours, "near-miss report", "near-miss reports")} from people.`;
  return `${first} ${second}`;
}

/** Whole percentage of `part` in `whole`, or null when it would not be a real share. */
export function share(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  if (part < 0 || part > whole) return null;
  return Math.round((part / whole) * 100);
}

export interface Bin {
  label: string;
  min: number;
  /** Inclusive; Infinity for the last bin. */
  max: number;
}

/** Legend bins for the number of records in one pile. */
export const BINS: readonly Bin[] = [
  { label: "1", min: 1, max: 1 },
  { label: "2", min: 2, max: 2 },
  { label: "3 to 5", min: 3, max: 5 },
  { label: "6 to 9", min: 6, max: 9 },
  { label: "10+", min: 10, max: Number.POSITIVE_INFINITY },
];

/** The legend bin for a pile of n records, or null for an empty or impossible pile. */
export function binOf(n: number): Bin | null {
  if (!Number.isInteger(n) || n < 1) return null;
  return BINS.find((b) => n >= b.min && n <= b.max) ?? null;
}

/**
 * The record drawing's text alternative: the total, the marks it is drawn as and the largest
 * mark, each from the data. `spotCounts` holds one count per mark. Crashes close enough to
 * overlap on this screen share a mark, so the number of marks depends on the drawing's width.
 */
export function spotsLabel(total: number, spotCounts: readonly number[], asOf?: string): string {
  const crashes = onFile(total, asOf);
  if (spotCounts.length === 1) return `${crashes}, drawn as one mark.`;
  const largest = Math.max(...spotCounts);
  return `${crashes}, drawn as ${spotCounts.length} marks; nearby crashes share a mark. The largest mark holds ${largest}.`;
}

/**
 * The drawing's text alternative for a screen reader, which cannot see the streets: the two
 * streets and, once the count is known, how many crashes are on file within the circle. Every
 * number comes from the data. It names no direction, so it holds for Georgia's dots too.
 */
export function stageLabel(
  streets: readonly [string, string],
  recordsTotal: number | null,
  radiusM: number,
  asOf?: string,
): string {
  const place = `${streets[0]} and ${streets[1]}.`;
  if (recordsTotal === null) return place;
  const crashes = onFile(recordsTotal, asOf);
  return `${place} ${crashes}${asOf === undefined ? "" : ","} within ${radiusM} m.`;
}

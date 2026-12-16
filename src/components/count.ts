// The words and numbers of a corner's headline: the count line, the legend bins for piles
// of records, and percentages that can never show NaN or divide by zero. Pure functions;
// the components only lay them out.

/** The legend under the drawing, the same on every corner. */
export const MARK_LEGEND = "Each mark is a spot. The number is crashes on file there.";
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
 * "384 crashes on file within 40 m, Sep 2017 to Dec 2026. 7 neighbors saw what never
 * became a record." With no neighbors yet, the second sentence is "0 neighbors yet."
 */
export function countLine(input: CountInput): string {
  const records = wholeAtLeast(input.recordsTotal, 0, "recordsTotal");
  const radius = wholeAtLeast(input.radiusM, 1, "radiusM");
  const neighbours = wholeAtLeast(input.neighboursPublic, 0, "neighboursPublic");
  const window = `${monthYear(input.windowStart)} to ${monthYear(input.windowEnd)}`;
  const first = `${plural(records, "crash", "crashes")} on file within ${radius} m, ${window}.`;
  const second =
    neighbours === 0
      ? "0 neighbors yet."
      : `${plural(neighbours, "neighbor", "neighbors")} saw what never became a record.`;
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
 * The record drawing's text alternative: the total, the spots and the largest spot, each from
 * the data. `spotCounts` holds one count per spot.
 */
export function spotsLabel(total: number, spotCounts: readonly number[]): string {
  const crashes = `${total} ${total === 1 ? "crash" : "crashes"} on file`;
  const where = total === 1 ? "where the record places it" : "where each record places it";
  if (spotCounts.length === 1) return `${crashes} at one spot, ${where}.`;
  const largest = Math.max(...spotCounts);
  return `${crashes} at ${spotCounts.length} spots, ${where}. The largest holds ${largest}.`;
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
): string {
  const place = `${streets[0]} and ${streets[1]}.`;
  if (recordsTotal === null) return place;
  const crashes = `${recordsTotal} ${recordsTotal === 1 ? "crash" : "crashes"} on file`;
  return `${place} ${crashes} within ${radiusM} m.`;
}

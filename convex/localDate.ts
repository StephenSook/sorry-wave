// A crash's calendar date where it happened, as plain "YYYY-MM-DD" text. The public views send
// this and never a timestamp, so no time of day leaves the server and no client can re-zone it.
//
// Stored times are UTC instants (each source's local time, converted by its bake). The zone
// rules are written out here instead of read from Intl, so they do not depend on the time zone
// data a runtime ships. They are the US rules in force since 2007; every snapshot window starts
// after that. convex/localDate.test.ts checks them against the platform's own data.

export type UsZone = "America/New_York" | "America/Chicago";

const STANDARD_OFFSET_H: Record<UsZone, number> = {
  "America/New_York": -5,
  "America/Chicago": -6,
};

const HOUR_MS = 3_600_000;

/** The day of the month of the `n`th Sunday of `month` (0 = January) in `year`. */
function nthSunday(year: number, month: number, n: number): number {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + ((7 - firstWeekday) % 7) + (n - 1) * 7;
}

/**
 * True when daylight time is in effect at `ms` in `zone`: from 02:00 local standard time on the
 * second Sunday of March to 02:00 local daylight time on the first Sunday of November.
 */
function inDaylightTime(ms: number, zone: UsZone): boolean {
  const year = new Date(ms).getUTCFullYear();
  const standard = STANDARD_OFFSET_H[zone];
  const starts = Date.UTC(year, 2, nthSunday(year, 2, 2), 2 - standard);
  const ends = Date.UTC(year, 10, nthSunday(year, 10, 1), 2 - (standard + 1));
  return ms >= starts && ms < ends;
}

/** The calendar date at `ms` in `zone`, as "YYYY-MM-DD". */
export function localDate(ms: number, zone: UsZone): string {
  const offsetH = STANDARD_OFFSET_H[zone] + (inDaylightTime(ms, zone) ? 1 : 0);
  return new Date(ms + offsetH * HOUR_MS).toISOString().slice(0, 10);
}

/** The zone of a corner's city ("Brooklyn, NY"). Throws for a state it does not know. */
export function zoneOfCity(city: string): UsZone {
  if (/, (NY|GA)$/.test(city)) return "America/New_York";
  if (/, IL$/.test(city)) return "America/Chicago";
  throw new Error(`no time zone for ${city}`);
}

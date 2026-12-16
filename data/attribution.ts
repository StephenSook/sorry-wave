// Credit lines and notices for the crash snapshots and corner geometry in data/.
// Show the matching credit on every corner that uses the data. See data/README.md.
import { retrievedAtProblem } from "./record-checks.mjs";

/** NYC: metadata attribution of h9gi-nx95 and bm4k-52h4 is "Police Department (NYPD)". */
export const NYC_CREDIT =
  "Crash data: NYC Open Data, Motor Vehicle Collisions (Crashes h9gi-nx95, Vehicles bm4k-52h4), Police Department (NYPD).";

/** Chicago: metadata attribution of 85ca-t3if and 68nd-jvt3 is "City of Chicago". */
export const CHICAGO_CREDIT =
  "Crash data: City of Chicago Data Portal, Traffic Crashes (Crashes 85ca-t3if, Vehicles 68nd-jvt3), Chicago Police Department.";

/**
 * The disclaimer the City of Chicago requires on any application built on its data, copied
 * word for word from https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html (the
 * "See Terms of Use" licence named in the 85ca-t3if metadata), fetched 2026-12-16. Only the
 * page's HTML spacing (a non-breaking space plus a space after each sentence) was reduced
 * to one space.
 */
export const CHICAGO_DISCLAIMER =
  "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one’s own risk.";

/** Two sentences copied word for word from the 85ca-t3if dataset description, 2026-12-16. */
export const CHICAGO_DATASET_NOTE =
  "Data are shown as is from the electronic crash reporting system (E-Crash) at CPD, excluding any personally identifiable information. Data from E-Crash are available for some police districts in 2015, but citywide data are not available until September 2017.";

/**
 * Georgia: GDOT's public Crash Data Dashboard, the source GDOT's Crash Reporting Unit named on
 * 2026-12-16 ("you will need to credit GDOT for the data"). The dashboard says it is "not
 * designed to provide specific details (precise location ...)" for an individual crash, so the
 * credit says the dots' locations are approximate. The rows are never committed.
 * scripts/seed-prod.mjs seeds them into production Convex from the private copy outside this
 * repo, and convex/corners.ts shows them only while the SW_GDOT_PUBLIC switch is exactly "1".
 * Every place the dots appear carries this credit. It names the download by the UTC date of the
 * manifest's retrieved_at, so the date is never typed by hand.
 */
export function gdotCredit(retrievedAt: string): string {
  return `Source: Georgia DOT Crash Data Dashboard, downloaded ${snapshotDay(retrievedAt)}. Locations are approximate.`;
}

/**
 * The UTC day of a manifest's retrieved_at: "2026-12-16T01:12:30Z" gives "2026-12-16". Throws
 * unless the value is a UTC time to the second on a day the calendar has, by the same rule the
 * seed checks corners with (retrievedAtProblem in data/record-checks.mjs).
 */
export function snapshotDay(retrievedAt: string): string {
  const problem = retrievedAtProblem(retrievedAt);
  if (problem !== undefined) throw new Error(problem);
  return retrievedAt.slice(0, 10);
}

/** Corner legs and road lines in data/corners are derived from OpenStreetMap (ODbL 1.0). */
export const OSM_CREDIT = "© OpenStreetMap contributors, ODbL";
export const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";

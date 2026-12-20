// The two lines about a corner's count that the iOS and Android apps show: how many crashes, on
// file as of which day, and how fresh that is. The words and the rules are the site's own
// (src/components/count.ts recordsLine, src/components/freshness.ts freshnessLine). This file
// writes them for a set of corners to data/native-contract/freshness.json, and each app's tests
// build the same lines from the same corners (MapTest.kt, MapTests.swift), so the three cannot
// drift apart.
// To accept a change on purpose: npx vitest run convex/nativeFreshness.test.ts -u
//
// TEST DATA: the counts, checks and clock times are invented.
import { expect, it } from "vitest";
import { recordsLine } from "../src/components/count";
import { countAsOf, freshnessLine } from "../src/components/freshness";
import { refreshedSlug } from "./seed";

const CHI = "chi-halsted-roosevelt";
const NYC = "nyc-atlantic-flatbush";
const GA = "ga-chastain-frey";
const CHECKED = "2026-12-16T10:37:05.250Z";
const REASON = "The city's data site did not answer.";

type Refresh = {
  added: number;
  checkedAt?: string;
  changedAt?: string;
  failure?: { at: string; reason?: string };
};

/** A corner as corners.pile sends it, with the fields the lines do not read left plain. */
function corner(
  slug: string,
  refresh?: Refresh,
  retrievedAt: string | null = "2026-12-15T04:39:52Z",
) {
  const georgia = slug.startsWith("ga-");
  return {
    _id: "corner",
    _creationTime: 0,
    slug,
    title: "Test corner",
    city: "Test city",
    sourceKind: georgia ? "dots" : "arrows",
    radiusM: 40,
    legs: [],
    snapshotSha256: "0".repeat(64),
    ...(retrievedAt === null ? {} : { retrievedAt }),
    windowStart: georgia ? "2021-01-13" : "2015-08-29",
    windowEnd: georgia ? "2025-12-20" : "2026-11-18",
    attribution: [],
    judgeDoor: false,
    ...(refresh === undefined ? {} : { refresh }),
  };
}

const failure = { at: "2026-12-17T10:37:05Z" };
const CASES: [string, ReturnType<typeof corner>, number, string][] = [
  ["a city not checked yet", corner(CHI), 384, "2026-12-15T12:00:00Z"],
  [
    "checked 48 hours ago",
    corner(CHI, { added: 0, checkedAt: CHECKED }),
    384,
    "2026-12-18T10:37:05.250Z",
  ],
  [
    "a moment past 48 hours",
    corner(CHI, { added: 0, checkedAt: CHECKED }),
    384,
    "2026-12-18T10:37:05.251Z",
  ],
  [
    "checked, then a failed check inside 48 hours",
    corner(NYC, { added: 2, checkedAt: CHECKED, failure: { ...failure, reason: REASON } }),
    676,
    "2026-12-17T12:00:00Z",
  ],
  [
    "stale, and the source said why",
    corner(NYC, { added: 2, checkedAt: CHECKED, failure: { ...failure, reason: REASON } }),
    676,
    "2026-12-19T12:00:00Z",
  ],
  [
    "stale, no reason known",
    corner(NYC, { added: 2, checkedAt: CHECKED, failure }),
    676,
    "2026-12-19T12:00:00Z",
  ],
  [
    "records added by a run that then stopped",
    corner(NYC, { added: 1, checkedAt: CHECKED, changedAt: "2026-12-17T23:59:59.999Z" }),
    675,
    "2026-12-19T12:00:00Z",
  ],
  ["no date known", corner(CHI, undefined, null), 1, "2026-12-19T12:00:00Z"],
  ["Georgia, long after its download", corner(GA), 226, "2026-12-19T12:00:00Z"],
  ["Georgia with no download day", corner(GA, undefined, null), 226, "2026-12-19T12:00:00Z"],
];

it("writes the two lines for each corner, as the site words them", async () => {
  const cases = CASES.map(([name, c, recordsTotal, now]) => {
    const dates = {
      retrievedAt: c.retrievedAt,
      checkedAt: c.refresh?.checkedAt,
      changedAt: c.refresh?.changedAt,
    };
    const fresh = {
      ...dates,
      refreshed: refreshedSlug(c.slug),
      windowEnd: c.windowEnd,
      failureReason: c.refresh?.failure?.reason,
    };
    return {
      name,
      corner: c,
      recordsTotal,
      now,
      count: recordsLine({ ...c, recordsTotal, asOf: countAsOf(dates) }),
      freshness: freshnessLine(fresh, Date.parse(now)),
    };
  });
  // Every kind of line is in the file, so no app can pass by never building one.
  const said = cases.map((c) => c.freshness).join("\n");
  for (const words of [
    "Checked 2026-12-16.",
    "Not updated since",
    "Not updated yet.",
    REASON,
    "Updated by hand.",
  ]) {
    expect(said).toContain(words);
  }
  await expect(JSON.stringify(cases, null, 2) + "\n").toMatchFileSnapshot(
    "../data/native-contract/freshness.json",
  );
});

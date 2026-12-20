import { describe, expect, it } from "vitest";
import {
  countAsOf,
  dayLabel,
  FRESH_MS,
  freshnessLine,
  isoDay,
  onFile,
  totalAsOf,
} from "./freshness";

// Fixture times, not clock readings: a bake and two checks.
const BAKE = "2026-12-16T04:39:52Z";
const CHECK = "2026-12-17T10:37:05Z";
const at = (iso: string, plusMs = 0) => Date.parse(iso) + plusMs;

describe("countAsOf", () => {
  it("dates a count by the later of its bake and its last good check", () => {
    expect(countAsOf({ retrievedAt: BAKE, checkedAt: CHECK })).toBe(CHECK);
    // A re-seed after the last check is the newer word on the count.
    expect(countAsOf({ retrievedAt: CHECK, checkedAt: BAKE })).toBe(CHECK);
    expect(countAsOf({ retrievedAt: BAKE, checkedAt: null })).toBe(BAKE);
    expect(countAsOf({ retrievedAt: null })).toBeUndefined();
    // An insert after the last good check (a run that stopped before its check was written).
    const INSERT = "2026-12-18T10:37:09Z";
    expect(countAsOf({ retrievedAt: BAKE, checkedAt: CHECK, changedAt: INSERT })).toBe(INSERT);
    expect(countAsOf({ retrievedAt: BAKE, checkedAt: INSERT, changedAt: CHECK })).toBe(INSERT);
    expect(countAsOf({ retrievedAt: "not a time", checkedAt: undefined })).toBeUndefined();
  });
});

describe("totalAsOf", () => {
  // Fixture times: Georgia's bake, a city checked last, and a city whose checks stopped before it.
  const georgia = { retrievedAt: "2026-12-16T04:39:52Z" };
  const fresh = { ...georgia, checkedAt: "2026-12-18T10:37:05Z" };
  const failing = { ...georgia, checkedAt: "2026-12-17T10:37:05Z" };

  it("never dates a stale source by a fresher one: the oldest corner dates the total", () => {
    expect(totalAsOf([fresh, failing])).toBe(failing.checkedAt);
    expect(totalAsOf([fresh, georgia, failing])).toBe(georgia.retrievedAt);
    expect(totalAsOf([georgia, fresh])).toBe(georgia.retrievedAt);
  });

  it("gives no date when there is no corner, or when one corner has none", () => {
    expect(totalAsOf([])).toBeUndefined();
    expect(totalAsOf([fresh, {}])).toBeUndefined();
  });
});

describe("days", () => {
  it("reads the UTC calendar day", () => {
    expect(isoDay(CHECK)).toBe("2026-12-17");
    expect(isoDay("2026-12-17T23:30:00-05:00")).toBe("2026-12-18");
    expect(isoDay("2026-12-04")).toBe("2026-12-04");
    expect(dayLabel(BAKE)).toBe("Dec 16, 2026");
    expect(dayLabel("2026-01-05")).toBe("Jan 5, 2026");
    expect(() => isoDay("yesterday")).toThrow(/not a date/);
  });

  it("says on file, with the day when it is known", () => {
    expect(onFile(384, BAKE)).toBe("384 crashes on file as of Dec 16, 2026");
    expect(onFile(1, BAKE)).toBe("1 crash on file as of Dec 16, 2026");
    expect(onFile(0, undefined)).toBe("0 crashes on file");
  });
});

describe("freshnessLine", () => {
  const chicago = {
    refreshed: true,
    windowEnd: "2026-12-15",
    retrievedAt: BAKE,
    checkedAt: CHECK,
    failureReason: null,
  };

  it("is fresh up to 48 hours after the last good check", () => {
    const fresh = "Crash records through 2026-12-15. Checked 2026-12-17.";
    expect(freshnessLine(chicago, at(CHECK))).toBe(fresh);
    expect(freshnessLine(chicago, at(CHECK, FRESH_MS))).toBe(fresh);
    expect(freshnessLine(chicago, at(CHECK, FRESH_MS + 1))).toBe("Not updated since 2026-12-17.");
  });

  it("adds the reason only when the source gave one", () => {
    const late = at(CHECK, FRESH_MS + 1);
    const reason = "The city's data site asked us to slow down.";
    expect(freshnessLine({ ...chicago, failureReason: reason }, late)).toBe(
      `Not updated since 2026-12-17. ${reason}`,
    );
    // A failed check with no reason says only how old the data is.
    expect(freshnessLine({ ...chicago, failureReason: null }, late)).toBe(
      "Not updated since 2026-12-17.",
    );
  });

  it("dates a never-checked city corner by its bake", () => {
    expect(freshnessLine({ ...chicago, checkedAt: null }, at(BAKE))).toBe(
      "Not updated since 2026-12-16.",
    );
    expect(freshnessLine({ ...chicago, checkedAt: null, retrievedAt: null }, at(BAKE))).toBe(
      "Not updated yet.",
    );
  });

  it("gives Georgia its own label, never the stale one", () => {
    const georgia = { ...chicago, refreshed: false, windowEnd: "2025-12-20", checkedAt: null };
    const label =
      "Georgia DOT crash data through 2025-12-20, downloaded 2026-12-16. Updated by hand.";
    expect(freshnessLine(georgia, at(BAKE))).toBe(label);
    expect(freshnessLine(georgia, at(BAKE, 365 * 24 * 3600 * 1000))).toBe(label);
    expect(freshnessLine({ ...georgia, retrievedAt: null }, at(BAKE))).toBe(
      "Georgia DOT crash data through 2025-12-20. Updated by hand.",
    );
  });
});

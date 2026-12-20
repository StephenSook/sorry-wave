import { describe, expect, it } from "vitest";
import {
  BINS,
  HIDDEN_ROWS_LINE,
  MARK_LEGEND,
  spotsLabel,
  stageLabel,
  NO_TURNS_NOTE,
  ILLUSTRATION_LINE,
  binOf,
  countLine,
  monthYear,
  share,
} from "./count";

describe("countLine", () => {
  it("names the day the count was on file, when it is known", () => {
    const input = {
      recordsTotal: 384,
      radiusM: 40,
      windowStart: "2017-09-28",
      windowEnd: "2026-12-01",
      neighboursPublic: 7,
    };
    expect(countLine({ ...input, asOf: "2026-12-17T10:37:05Z" })).toBe(
      "384 crashes on file as of Dec 17, 2026, within 40 m, Sep 2017 to Dec 2026. 7 near-miss reports from people.",
    );
    expect(spotsLabel(384, [380, 4], "2026-12-16T04:39:52Z")).toBe(
      "384 crashes on file as of Dec 16, 2026, drawn as 2 marks; nearby crashes share a mark. The largest mark holds 380.",
    );
    expect(stageLabel(["Halsted St", "Roosevelt Rd"], 384, 40, "2026-12-16T04:39:52Z")).toBe(
      "Halsted St and Roosevelt Rd. 384 crashes on file as of Dec 16, 2026, within 40 m.",
    );
  });

  it("states the crashes, the radius, the window and the near-miss reports", () => {
    expect(
      countLine({
        recordsTotal: 384,
        radiusM: 40,
        windowStart: "2017-09-28",
        windowEnd: "2026-12-01",
        neighboursPublic: 7,
      }),
    ).toBe(
      "384 crashes on file within 40 m, Sep 2017 to Dec 2026. 7 near-miss reports from people.",
    );
  });

  it("uses the zero state when no one has reported yet", () => {
    const line = countLine({
      recordsTotal: 113,
      radiusM: 40,
      windowStart: "2023-12-18",
      windowEnd: "2026-11-17",
      neighboursPublic: 0,
    });
    expect(line).toBe(
      "113 crashes on file within 40 m, Dec 2023 to Nov 2026. 0 near-miss reports from people yet.",
    );
    expect(line).toContain("40 m");
  });

  it("uses the singular for one crash and one report", () => {
    expect(
      countLine({
        recordsTotal: 1,
        radiusM: 40,
        windowStart: "2025-01-01",
        windowEnd: "2025-01-31",
        neighboursPublic: 1,
      }),
    ).toBe("1 crash on file within 40 m, Jan 2025 to Jan 2025. 1 near-miss report from people.");
  });

  it("refuses a count that is not a whole number of zero or more", () => {
    const base = {
      recordsTotal: 3,
      radiusM: 40,
      windowStart: "2025-01-01",
      windowEnd: "2025-02-01",
      neighboursPublic: 0,
    };
    expect(() => countLine({ ...base, recordsTotal: -1 })).toThrow();
    expect(() => countLine({ ...base, neighboursPublic: Number.NaN })).toThrow();
    expect(() => countLine({ ...base, radiusM: 0 })).toThrow();
    expect(() => countLine({ ...base, radiusM: 40.5 })).toThrow();
  });
});

describe("monthYear", () => {
  it("reads the date in UTC, so a month never shifts by time zone", () => {
    expect(monthYear("2026-12-01")).toBe("Dec 2026");
    expect(monthYear("2014-05-30T21:30:00Z")).toBe("May 2014");
    expect(monthYear("2026-01-01T00:00:00Z")).toBe("Jan 2026");
    expect(monthYear("2024-02-29")).toBe("Feb 2024");
  });

  it("refuses text that is not a date", () => {
    expect(() => monthYear("not a date")).toThrow();
  });

  it.each(["2026-02-31", "2026-13-01", "2023-12-00", "2025-02-29"])(
    "refuses %s, a day the calendar does not have, rather than roll it into another month",
    (day) => {
      expect(() => monthYear(day)).toThrow();
    },
  );
});

describe("share", () => {
  it("returns a finite whole percentage", () => {
    expect(share(1, 3)).toBe(33);
    expect(share(3, 3)).toBe(100);
  });

  it("returns null instead of dividing by zero or by a bad number", () => {
    expect(share(0, 0)).toBeNull();
    expect(share(1, Number.NaN)).toBeNull();
    expect(share(Number.POSITIVE_INFINITY, 4)).toBeNull();
    expect(share(5, 4)).toBeNull();
  });
});

describe("bins", () => {
  it("puts every pile size in exactly one legend bin", () => {
    expect(BINS.map((b) => b.label)).toEqual(["1", "2", "3 to 5", "6 to 9", "10+"]);
    const cases: [number, string][] = [
      [1, "1"],
      [2, "2"],
      [3, "3 to 5"],
      [5, "3 to 5"],
      [6, "6 to 9"],
      [9, "6 to 9"],
      [10, "10+"],
      [674, "10+"],
    ];
    for (const [n, label] of cases) expect(binOf(n)?.label).toBe(label);
  });

  it("has no bin for zero or a bad count", () => {
    expect(binOf(0)).toBeNull();
    expect(binOf(2.5)).toBeNull();
    expect(binOf(-3)).toBeNull();
  });
});

describe("fixed lines", () => {
  it("keeps one legend for every corner, a no-turns note about the file only, and the report line", () => {
    expect(MARK_LEGEND).toBe("Each mark groups nearby crashes. The number is how many.");
    expect(NO_TURNS_NOTE).toBe("This file has no turn data.");
    expect(HIDDEN_ROWS_LINE).toBe("Counted, not drawn on this map.");
    expect(NO_TURNS_NOTE).not.toMatch(/Georgia/);
    expect(ILLUSTRATION_LINE).toBe(
      "Illustration only. Not a police report. Call 911 in an emergency.",
    );
  });
});

describe("spotsLabel", () => {
  it("names the total, the marks and the largest mark, from the data", () => {
    expect(spotsLabel(674, [655, 10, 9])).toBe(
      "674 crashes on file, drawn as 3 marks; nearby crashes share a mark. The largest mark holds 655.",
    );
    expect(spotsLabel(2, [1, 1])).toBe(
      "2 crashes on file, drawn as 2 marks; nearby crashes share a mark. The largest mark holds 1.",
    );
    expect(spotsLabel(5, [5])).toBe("5 crashes on file, drawn as one mark.");
    expect(spotsLabel(1, [1])).toBe("1 crash on file, drawn as one mark.");
  });
});

describe("stageLabel", () => {
  it("names the place and, once known, the count from the data, with no direction words", () => {
    expect(stageLabel(["Halsted St", "Roosevelt Rd"], 384, 40)).toBe(
      "Halsted St and Roosevelt Rd. 384 crashes on file within 40 m.",
    );
    expect(stageLabel(["Chastain Rd", "Frey Rd"], 1, 40)).toBe(
      "Chastain Rd and Frey Rd. 1 crash on file within 40 m.",
    );
    expect(stageLabel(["Atlantic Ave", "Flatbush Ave"], null, 40)).toBe(
      "Atlantic Ave and Flatbush Ave.",
    );
    expect(stageLabel(["Chastain Rd", "Frey Rd"], 113, 40)).not.toMatch(
      /\b(north|south|east|west|left|right|turn|straight|bound)/i,
    );
  });
});

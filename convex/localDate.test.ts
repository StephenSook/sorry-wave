import { describe, expect, it } from "vitest";
import { localDate, zoneOfCity, type UsZone } from "./localDate";

const ZONES: UsZone[] = ["America/New_York", "America/Chicago"];
const HOUR_MS = 3_600_000;

const FORMATS = new Map(
  ZONES.map((zone) => [
    zone,
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }),
  ]),
);

/** The calendar date at `ms` in `zone`, as the platform's own time zone data gives it. */
function intlDate(ms: number, zone: UsZone): string {
  // en-CA formats a date as YYYY-MM-DD.
  return FORMATS.get(zone)!.format(ms);
}

describe("localDate", () => {
  it(
    "agrees with the platform's time zone data every hour from 2008 to 2030",
    { timeout: 60_000 },
    () => {
      let checked = 0;
      for (const zone of ZONES) {
        for (let ms = Date.UTC(2008, 0, 1); ms < Date.UTC(2031, 0, 1); ms += HOUR_MS) {
          expect(localDate(ms, zone)).toBe(intlDate(ms, zone));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(400_000);
    },
  );

  it("agrees every 15 minutes through the first half of March and November, 2008 to 2030", () => {
    // Every daylight time change falls in these two weeks; around it, a late-evening instant's
    // date depends on which offset is in force.
    let checked = 0;
    for (const zone of ZONES) {
      for (let year = 2008; year <= 2030; year++) {
        for (const month of [2, 10]) {
          for (let ms = Date.UTC(year, month, 1); ms < Date.UTC(year, month, 15); ms += 900_000) {
            const want = intlDate(ms, zone);
            if (localDate(ms, zone) !== want) {
              expect(localDate(ms, zone), new Date(ms).toISOString()).toBe(want);
            }
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(120_000);
  });

  it("gives the local date of a late-evening crash, which is already the next day in UTC", () => {
    // 21:40 Eastern on 15 Jan 2025 is 02:40 UTC on the 16th.
    expect(localDate(Date.UTC(2025, 0, 16, 2, 40), "America/New_York")).toBe("2025-01-15");
    // 23:00 Central on 23 Sep 2015 is 04:00 UTC on the 24th.
    expect(localDate(Date.UTC(2015, 8, 24, 4, 0), "America/Chicago")).toBe("2015-09-23");
  });
});

describe("zoneOfCity", () => {
  it("maps each corner's state to its zone", () => {
    expect(zoneOfCity("Brooklyn, NY")).toBe("America/New_York");
    expect(zoneOfCity("Kennesaw, GA")).toBe("America/New_York");
    expect(zoneOfCity("Chicago, IL")).toBe("America/Chicago");
  });

  it("refuses a city it has no zone for, rather than guessing", () => {
    expect(() => zoneOfCity("Phoenix, AZ")).toThrow("no time zone for Phoenix, AZ");
  });
});

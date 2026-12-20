import { expect, it } from "vitest";
import { movementsShown } from "./tallies";

// Test data: two vehicles of one crash.
const vehicles = [
  { leg: "roosevelt-w", maneuver: "LEFT" as const },
  { leg: "halsted-n", maneuver: "STRAIGHT" as const },
];

// The map, the stored counts and the match a save returns all read a record through this.
it("gives a city record its movements, and a Georgia (gdot) row none, whatever it holds", () => {
  const given = { movementKey: "roosevelt-w:LEFT", otherMovements: ["halsted-n:STRAIGHT"] };
  expect(movementsShown({ source: "chicago", vehicles })).toEqual(given);
  expect(movementsShown({ source: "gdot", vehicles })).toEqual({});
});

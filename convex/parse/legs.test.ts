import { describe, expect, it } from "vitest";
import { angleDiff, exitLeg, resolveLegs, type Maneuver } from "./legs";
import type { CornerLeg, CornerLexicon } from "./lexicon";

const legs: CornerLeg[] = [
  { legId: "atlantic-e", streetId: "atlantic", bearingDeg: 118 },
  { legId: "atlantic-w", streetId: "atlantic", bearingDeg: 295 },
  { legId: "flatbush-s", streetId: "flatbush", bearingDeg: 149 },
  { legId: "flatbush-n", streetId: "flatbush", bearingDeg: 334 },
];
const corner: CornerLexicon = { slug: "nyc-atlantic-flatbush", streets: [], legs };
const leg = (id: string) => legs.find((l) => l.legId === id)!;

describe("angleDiff", () => {
  it("is signed, clockwise positive, in (-180, 180]", () => {
    expect(angleDiff(10, 350)).toBe(20);
    expect(angleDiff(350, 10)).toBe(-20);
    expect(angleDiff(180, 0)).toBe(180);
    expect(angleDiff(0, 180)).toBe(180);
  });
});

describe("exitLeg at Atlantic Ave x Flatbush Ave (skewed)", () => {
  // Coming in on a leg means travelling toward the centre: heading = leg bearing + 180.
  const table: [string, Maneuver, string][] = [
    ["atlantic-e", "STRAIGHT", "atlantic-w"],
    ["atlantic-e", "RIGHT", "flatbush-n"],
    ["atlantic-e", "LEFT", "flatbush-s"],
    ["atlantic-w", "STRAIGHT", "atlantic-e"],
    ["atlantic-w", "RIGHT", "flatbush-s"],
    ["atlantic-w", "LEFT", "flatbush-n"],
    ["flatbush-s", "STRAIGHT", "flatbush-n"],
    ["flatbush-n", "STRAIGHT", "flatbush-s"],
    ["flatbush-n", "U_TURN", "flatbush-n"],
  ];
  it.each(table)("from %s going %s exits by %s", (from, maneuver, to) => {
    expect(exitLeg(leg(from), maneuver, legs)?.legId).toBe(to);
  });

  it("left and right from opposite approaches are mirror images", () => {
    expect(exitLeg(leg("atlantic-e"), "RIGHT", legs)?.streetId).toBe("flatbush");
    expect(exitLeg(leg("atlantic-w"), "LEFT", legs)?.streetId).toBe("flatbush");
  });
});

describe("resolveLegs", () => {
  it("has no exit for a straight move at a T junction", () => {
    const t: CornerLexicon = {
      slug: "t",
      streets: [],
      legs: [
        { legId: "a", streetId: "main", bearingDeg: 90 },
        { legId: "b", streetId: "main", bearingDeg: 270 },
        { legId: "c", streetId: "side", bearingDeg: 0 },
      ],
    };
    expect(resolveLegs(t, "STRAIGHT", "side").status).toBe("no_exit");
    expect(resolveLegs(t, "RIGHT", "side")).toMatchObject({ status: "placed", toLeg: "b" });
  });

  it("leaves both approaches open at a full crossing", () => {
    expect(resolveLegs(corner, "RIGHT", "atlantic", "flatbush").status).toBe("ambiguous");
    expect(resolveLegs(corner, "STRAIGHT", "atlantic", "atlantic").options).toHaveLength(2);
  });
});

import { describe, expect, it } from "vitest";
import { collisionLabel } from "./collisionLabel";

describe("collisionLabel", () => {
  // Every Manner of Collision value in GDOT's Crash Data Dashboard export for Cobb County.
  it.each([
    ["Angle Crash", "Angle"],
    ["Angle", "Angle"],
    ["Head On", "Head on"],
    ["Rear End", "Rear end"],
    ["Sideswipe-Same Direction", "Sideswipe, same direction"],
    ["Sideswipe-Opposite Direction", "Sideswipe, opposite direction"],
    ["Not a Collision with Motor Vehicle", "Not a collision with a motor vehicle"],
    ["(None)", "No collision type given"],
  ])("labels GDOT's %j as %j", (value, label) => {
    expect(collisionLabel(value)).toBe(label);
  });

  it("shows a value it has no label for exactly as the source wrote it", () => {
    expect(collisionLabel("03-Rear End")).toBe("03-Rear End");
    expect(collisionLabel("SYNTHETIC")).toBe("SYNTHETIC");
    expect(collisionLabel("REAR END")).toBe("REAR END");
    expect(collisionLabel("")).toBe("");
  });

  it("does not trim or change the case of a value before looking it up", () => {
    expect(collisionLabel(" Rear End")).toBe(" Rear End");
    expect(collisionLabel("rear end")).toBe("rear end");
  });

  it("does not treat names on the object prototype as labels", () => {
    expect(collisionLabel("toString")).toBe("toString");
    expect(collisionLabel("constructor")).toBe("constructor");
  });

  it("gives null for a record with no collision type", () => {
    expect(collisionLabel(null)).toBeNull();
  });
});

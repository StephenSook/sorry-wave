import { describe, expect, it } from "vitest";
import { collisionLabel } from "./collisionLabel";

describe("collisionLabel", () => {
  // The five GDOT GeoPI collision types found at the two Georgia corners.
  it.each([
    ["01-Angle", "Angle"],
    ["02-Head On", "Head on"],
    ["03-Rear End", "Rear end"],
    ["04-Sideswipe-Same Direction", "Sideswipe, same direction"],
    ["06-Not A Collision with Motor Vehicle", "Not a collision with a motor vehicle"],
  ])("labels GDOT's %j as %j", (value, label) => {
    expect(collisionLabel(value)).toBe(label);
  });

  it("shows a value it has no label for exactly as the source wrote it", () => {
    expect(collisionLabel("05-Sideswipe-Opposite Direction")).toBe(
      "05-Sideswipe-Opposite Direction",
    );
    expect(collisionLabel("SYNTHETIC")).toBe("SYNTHETIC");
    expect(collisionLabel("REAR END")).toBe("REAR END");
    expect(collisionLabel("")).toBe("");
  });

  it("does not trim or change the case of a value before looking it up", () => {
    expect(collisionLabel(" 01-Angle")).toBe(" 01-Angle");
    expect(collisionLabel("01-angle")).toBe("01-angle");
  });

  it("does not treat names on the object prototype as labels", () => {
    expect(collisionLabel("toString")).toBe("toString");
    expect(collisionLabel("constructor")).toBe("constructor");
  });

  it("gives null for a record with no collision type", () => {
    expect(collisionLabel(null)).toBeNull();
  });
});

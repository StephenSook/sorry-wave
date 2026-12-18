import { describe, expect, it } from "vitest";
import { CORNER_CENTRES, onGlobe } from "./places";

const files = import.meta.glob<{ slug: string; center: { lat: number; lon: number } }>(
  "../data/corners/*.json",
  { eager: true, import: "default" },
);

describe("CORNER_CENTRES", () => {
  it("matches the center of every corner file in data/corners, and names no other corner", () => {
    const corners = Object.values(files);
    expect(corners.length).toBeGreaterThanOrEqual(4);
    const fromFiles = Object.fromEntries(
      corners.map((c) => [c.slug, { latitude: c.center.lat, longitude: c.center.lon }]),
    );
    expect(CORNER_CENTRES).toEqual(fromFiles);
  });
});

describe("onGlobe", () => {
  it("takes a point on the globe and refuses one off it", () => {
    expect(onGlobe({ latitude: 34.036, longitude: -84.579 })).toBe(true);
    expect(onGlobe({ latitude: -90, longitude: 180 })).toBe(true);
    expect(onGlobe({ latitude: 90.5, longitude: 0 })).toBe(false);
    expect(onGlobe({ latitude: 0, longitude: -180.1 })).toBe(false);
    expect(onGlobe({ latitude: Number.NaN, longitude: 0 })).toBe(false);
    expect(onGlobe({ latitude: 0, longitude: Number.POSITIVE_INFINITY })).toBe(false);
  });
});

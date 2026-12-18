// The home page's map (src/map/usStates.ts) is exactly what scripts/bake-us-map.mjs makes from
// the committed Natural Earth file, and the bake refuses any other file.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bake, OUT, RAW, RAW_SHA256, render } from "../scripts/bake-us-map.mjs";

describe("bake-us-map", () => {
  it("reproduces the committed map byte for byte", () => {
    expect(render(bake(readFileSync(RAW)))).toBe(readFileSync(OUT, "utf8"));
  });

  it("refuses a raw file whose sha256 is not the recorded one", () => {
    const bytes = Buffer.concat([readFileSync(RAW), Buffer.from(" ")]);
    expect(() => bake(bytes)).toThrow(/sha256/);
  });

  it("matches the capture record, which says the data is public domain", () => {
    const capture = JSON.parse(readFileSync("data/raw/naturalearth/capture.json", "utf8"));
    expect(capture.sha256).toBe(RAW_SHA256);
    expect(capture.license).toContain("in the public domain");
  });

  it("draws the lower 48 and DC, and leaves out Alaska and Hawaii", () => {
    const { map, path } = bake(readFileSync(RAW));
    expect(path.match(/M/g)?.length).toBeGreaterThanOrEqual(49);
    // Every point is inside the drawing.
    for (const [x, y] of path.matchAll(/(\d+) (\d+)/g).map((m) => [Number(m[1]), Number(m[2])])) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(map.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(map.height);
    }
    // The lower 48 span about 58 degrees of longitude; with Alaska it would be far wider.
    expect(map.width / (map.cosLat * map.scale)).toBeLessThan(60);
  });
});

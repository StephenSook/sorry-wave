// The per-corner tables in data/record-checks.mjs, which the seed scripts and convex/seed.ts share.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SOURCE_KINDS, SOURCES } from "./record-checks.mjs";

const CORNERS = fileURLToPath(new URL("./corners", import.meta.url));

describe("SOURCES and SOURCE_KINDS", () => {
  it("name exactly the corners in data/corners", () => {
    const slugs = readdirSync(CORNERS)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -".json".length))
      .sort();
    expect(Object.keys(SOURCES).sort()).toEqual(slugs);
    expect(Object.keys(SOURCE_KINDS).sort()).toEqual(slugs);
  });

  it("draw Georgia (gdot) corners as dots and every other corner as arrows", () => {
    for (const slug of Object.keys(SOURCES)) {
      expect([slug, SOURCE_KINDS[slug]]).toEqual([
        slug,
        SOURCES[slug] === "gdot" ? "dots" : "arrows",
      ]);
    }
    expect(SOURCES).toEqual({
      "nyc-atlantic-flatbush": "nyc",
      "chi-halsted-roosevelt": "chicago",
      "ga-chastain-frey": "gdot",
      "ga-frey-skipspann": "gdot",
    });
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(SOURCES)).toBe(true);
    expect(Object.isFrozen(SOURCE_KINDS)).toBe(true);
  });
});

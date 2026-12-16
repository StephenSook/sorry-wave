// The per-corner tables in data/record-checks.mjs, which the seed scripts and convex/seed.ts share.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cornerProblem, SOURCE_KINDS, SOURCES } from "./record-checks.mjs";

const CORNERS = fileURLToPath(new URL("./corners", import.meta.url));
const readJson = (path: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8"));

describe("the shipped corners", () => {
  it.each(Object.keys(SOURCES))(
    "%s passes every corner check, with a whole radius and real window days",
    (slug) => {
      const corner = readJson(`./corners/${slug}.json`);
      const manifest = readJson(`./snapshots/${slug}/manifest.json`);
      // The upsertCorner arguments scripts/seed-core.mjs (loadCorner) builds before any records.
      const args = {
        slug,
        city: corner.city,
        radiusM: manifest.radius_m,
        legs: corner.legs.map(({ legId, name, bearingDeg }: Record<string, unknown>) => ({
          legId,
          name,
          bearingDeg,
        })),
        snapshotSha256: manifest.sha256,
        windowStart: manifest.window_start,
        windowEnd: manifest.window_end,
        retrievedAt: manifest.retrieved_at,
        createOnly: true,
      };
      expect(cornerProblem(args)).toBeUndefined();
      expect(Number.isInteger(args.radiusM)).toBe(true);
    },
  );
});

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

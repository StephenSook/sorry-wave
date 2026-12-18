// Tests for the nearest-corner query (convex/geo.ts) on the Geospatial component. Every
// expected distance below was computed by hand with the haversine formula on a sphere of radius
// 6,371,010 m (the radius S2 uses), before the code was written.
import { convexTest } from "convex-test";
import geospatialTest from "@convex-dev/geospatial/test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { CORNER_CENTRES, NEAREST_WITHIN_M } from "./places";

type Slug = keyof typeof CORNER_CENTRES;

const TITLES: Record<Slug, string> = {
  "chi-halsted-roosevelt": "Halsted St x Roosevelt Rd",
  "ga-chastain-frey": "Chastain Rd x Frey Rd",
  "ga-frey-skipspann": "Frey Rd x Skip Spann Connector",
  "nyc-atlantic-flatbush": "Atlantic Ave x Flatbush Ave",
};

/** A corner row with only what the queries read; no records. */
function cornerRow(slug: Slug, staging = false) {
  return {
    slug,
    title: TITLES[slug],
    city: "SYNTHETIC",
    sourceKind: "arrows" as const,
    radiusM: 40,
    legs: [],
    snapshotSha256: "0".repeat(64),
    windowStart: "2020-01-01",
    windowEnd: "2020-12-31",
    attribution: [],
    judgeDoor: false,
    ...(staging ? { staging: true as const } : {}),
  };
}

async function setup(opts: { staging?: Slug[]; missing?: Slug[] } = {}) {
  const t = convexTest(schema, modules);
  geospatialTest.register(t);
  await t.run(async (ctx) => {
    for (const slug of Object.keys(CORNER_CENTRES) as Slug[]) {
      if (opts.missing?.includes(slug)) continue;
      await ctx.db.insert("corners", cornerRow(slug, opts.staging?.includes(slug)));
    }
  });
  await t.mutation(internal.geo.indexCorners, {});
  return t;
}

describe("geo.nearestCorner", () => {
  it("a fixed point returns the hand-computed nearest corner", async () => {
    const t = await setup();
    // 53.49 m from Frey Rd x Skip Spann Connector; 342.14 m from Chastain Rd x Frey Rd.
    const ga = await t.query(api.geo.nearestCorner, { latitude: 34.036, longitude: -84.579 });
    expect(ga).toMatchObject({
      kind: "near",
      slug: "ga-frey-skipspann",
      title: "Frey Rd x Skip Spann Connector",
    });
    expect(ga?.kind === "near" && ga.distanceM).toBeCloseTo(53.49, 0);

    // 115.03 m from Chastain Rd x Frey Rd; 275.22 m from Frey Rd x Skip Spann Connector.
    const ga2 = await t.query(api.geo.nearestCorner, { latitude: 34.034, longitude: -84.5795 });
    expect(ga2).toMatchObject({ kind: "near", slug: "ga-chastain-frey" });
    expect(ga2?.kind === "near" && ga2.distanceM).toBeCloseTo(115.03, 0);

    // 0.0089932 degrees of latitude is 1,000 m due north of Halsted St x Roosevelt Rd.
    const chi = await t.query(api.geo.nearestCorner, {
      latitude: 41.8671665 + 0.008993201943346867,
      longitude: -87.6469157,
    });
    expect(chi).toMatchObject({ kind: "near", slug: "chi-halsted-roosevelt" });
    expect(chi?.kind === "near" && chi.distanceM).toBeCloseTo(1000, 0);
  });

  it("a point far from every corner says so plainly", async () => {
    const t = await setup();
    // Denver: the nearest corner (Halsted St x Roosevelt Rd) is 1,476 km away.
    const far = await t.query(api.geo.nearestCorner, { latitude: 39.7392, longitude: -104.9903 });
    expect(far).toEqual({ kind: "none", withinM: NEAREST_WITHIN_M });
  });

  it("never answers with a corner still in its first seed, or one with no row", async () => {
    const staged = await setup({ staging: ["ga-frey-skipspann"] });
    const a = await staged.query(api.geo.nearestCorner, { latitude: 34.036, longitude: -84.579 });
    expect(a).toMatchObject({ kind: "near", slug: "ga-chastain-frey" });

    const gone = await setup({ missing: ["ga-frey-skipspann", "ga-chastain-frey"] });
    const b = await gone.query(api.geo.nearestCorner, { latitude: 34.036, longitude: -84.579 });
    expect(b).toEqual({ kind: "none", withinM: NEAREST_WITHIN_M });
  });

  it("refuses a point off the globe", async () => {
    const t = await setup();
    await expect(t.query(api.geo.nearestCorner, { latitude: 91, longitude: 0 })).rejects.toThrow(
      /off the globe/,
    );
    await expect(
      t.query(api.geo.nearestCorner, { latitude: Number.NaN, longitude: 0 }),
    ).rejects.toThrow(/off the globe/);
  });

  it("returns only the corner, its title and the distance: no coordinates", async () => {
    const t = await setup();
    const near = await t.query(api.geo.nearestCorner, { latitude: 34.036, longitude: -84.579 });
    expect(Object.keys(near ?? {}).sort()).toEqual(["distanceM", "kind", "slug", "title"]);
  });
});

describe("geo.indexCorners", () => {
  it("indexes every corner once, and a second run writes nothing", async () => {
    const t = convexTest(schema, modules);
    geospatialTest.register(t);
    const first = await t.mutation(internal.geo.indexCorners, {});
    expect(first).toEqual({ written: Object.keys(CORNER_CENTRES).length, kept: 0 });
    const second = await t.mutation(internal.geo.indexCorners, {});
    expect(second).toEqual({ written: 0, kept: Object.keys(CORNER_CENTRES).length });
  });
});

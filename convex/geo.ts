// The nearest corner to a point someone picked on the map, on the Convex Geospatial component.
// The point comes from a tap or the arrow keys on a drawn map of the states: the app never asks
// for the device's location and never looks up a typed place.
import { GeospatialIndex } from "@convex-dev/geospatial";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import { cornerBySlug } from "./corners";
import { CORNER_CENTRES, NEAREST_WITHIN_M, onGlobe } from "./places";

type Slug = keyof typeof CORNER_CENTRES;

/** Every corner's centre, keyed by its public slug. */
export const cornerIndex = new GeospatialIndex<Slug>(components.geospatial);

/** How many index hits to look through for one a visitor may see (a corner in its first seed is skipped). */
const CANDIDATES = 8;

/**
 * Put every corner's centre in the index. Safe to run any number of times: a corner whose stored
 * point already matches is left alone. scripts/deploy.sh runs it after each deploy.
 */
export const indexCorners = internalMutation({
  args: {},
  returns: v.object({ written: v.number(), kept: v.number() }),
  handler: async (ctx) => {
    let written = 0;
    let kept = 0;
    for (const [slug, point] of Object.entries(CORNER_CENTRES) as [
      Slug,
      (typeof CORNER_CENTRES)[Slug],
    ][]) {
      const stored = await cornerIndex.get(ctx, slug);
      if (
        stored &&
        stored.coordinates.latitude === point.latitude &&
        stored.coordinates.longitude === point.longitude
      ) {
        kept++;
        continue;
      }
      await cornerIndex.insert(ctx, slug, { ...point }, {}, 0);
      written++;
    }
    return { written, kept };
  },
});

/**
 * The corner nearest a picked point, within NEAREST_WITHIN_M. Returns the corner's slug, title
 * and how far it is, or a plain "none" when no corner is that close. Never returns coordinates.
 */
export const nearestCorner = query({
  args: { latitude: v.number(), longitude: v.number() },
  returns: v.union(
    v.object({
      kind: v.literal("near"),
      slug: v.string(),
      title: v.string(),
      distanceM: v.number(),
    }),
    v.object({ kind: v.literal("none"), withinM: v.number() }),
  ),
  handler: async (ctx, point) => {
    if (!onGlobe(point)) throw new Error("That point is off the globe.");
    const hits = await cornerIndex.nearest(ctx, {
      point,
      limit: CANDIDATES,
      maxDistance: NEAREST_WITHIN_M,
    });
    for (const hit of hits) {
      const corner = await cornerBySlug(ctx, hit.key);
      if (!corner) continue;
      return {
        kind: "near" as const,
        slug: corner.slug,
        title: corner.title,
        distanceM: hit.distance,
      };
    }
    return { kind: "none" as const, withinM: NEAREST_WITHIN_M };
  },
});

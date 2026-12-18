// Where each corner is, as a point on the Earth, and how far "nearest" reaches. No server
// imports, so the home page's map (src/components/NearestMap.tsx) reads the same values the
// nearest-corner query (convex/geo.ts) uses.

/** A point on the Earth in degrees. */
export type LatLng = { latitude: number; longitude: number };

/**
 * Each corner's centre, copied from the `center` of its file in data/corners/. A test
 * (convex/places.test.ts) fails if the two ever differ.
 */
export const CORNER_CENTRES = {
  "chi-halsted-roosevelt": { latitude: 41.8671665, longitude: -87.6469157 },
  "ga-chastain-frey": { latitude: 34.03299, longitude: -84.57977 },
  "ga-frey-skipspann": { latitude: 34.03646, longitude: -84.57917 },
  "nyc-atlantic-flatbush": { latitude: 40.6840665, longitude: -73.9774813 },
} as const satisfies Record<string, LatLng>;

/** A picked point farther than this from every corner has no nearest corner. */
export const NEAREST_WITHIN_M = 50_000;

/** True for a finite point on the globe: latitude -90 to 90, longitude -180 to 180. */
export function onGlobe(p: LatLng): boolean {
  return (
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180
  );
}

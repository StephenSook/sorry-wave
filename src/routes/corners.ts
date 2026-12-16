/** The corners this app knows. A slug outside this map is a 404. */
export const CORNERS = {
  "ga-chastain-frey": ["Chastain Rd", "Frey Rd"],
  "ga-frey-skipspann": ["Frey Rd", "Skip Spann Connector"],
  "nyc-atlantic-flatbush": ["Atlantic Ave", "Flatbush Ave"],
  "chi-halsted-roosevelt": ["Halsted St", "Roosevelt Rd"],
} as const satisfies Record<string, readonly [string, string]>;

export type CornerSlug = keyof typeof CORNERS;

export const CORNER_SLUGS = Object.keys(CORNERS) as CornerSlug[];

export function isCornerSlug(value: string): value is CornerSlug {
  return Object.hasOwn(CORNERS, value);
}

/** The two streets that cross, in the order the corner is named. */
export function cornerStreets(slug: CornerSlug): readonly [string, string] {
  return CORNERS[slug];
}

export function cornerName(slug: CornerSlug): string {
  const [first, second] = CORNERS[slug];
  return `${first} x ${second}`;
}

/** The short place code that starts the slug, in capitals: GA, NYC or CHI. */
export function cornerRegion(slug: CornerSlug): string {
  return slug.slice(0, slug.indexOf("-")).toUpperCase();
}

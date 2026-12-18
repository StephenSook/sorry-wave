// Where the "Who is already working on this corner" panel looks, and the checks every row
// passes. Pure: no Convex, no network. convex/cornerWork.ts runs the searches and reads.
//
// A row is kept only when all of these hold:
// - its URL is on an official transport agency's site (AGENCIES); the agency name comes from
//   that rule, never from the page or a model;
// - the page names both of the corner's streets (namesCorner);
// - its title and its one sentence are the page's own words, found in the page's text
//   (inPage). Firecrawl's JSON extraction invented a project, a summary and a date for two
//   GDOT GeoPI pages on 2026-12-18 whose text never mentions Frey Road, so nothing it says is
//   kept unless the page itself says it.

/** One official source: a set of hosts, the paths on them that count, and its name. */
export type AgencyRule = {
  hosts: readonly string[];
  path: RegExp;
  exclude?: RegExp;
  agency: string;
};

export const AGENCIES: readonly AgencyRule[] = [
  { hosts: ["www.nyc.gov", "nyc.gov"], path: /^\/html\/dot\//i, agency: "NYC DOT" },
  {
    hosts: ["www.chicago.gov", "chicago.gov"],
    path: /\/depts\/cdot\//i,
    agency: "Chicago DOT (CDOT)",
  },
  {
    hosts: ["www.chicago.gov", "chicago.gov"],
    path: /vision-?zero/i,
    agency: "Vision Zero Chicago",
  },
  { hosts: ["data.cityofchicago.org"], path: /^\//, agency: "Chicago Data Portal" },
  {
    hosts: ["www.dot.ga.gov", "dot.ga.gov"],
    path: /^\//,
    // GeoPI is a map app: a scrape gets its menu, never the project (seen on 2026-12-18).
    exclude: /^\/applications\/geopi\//i,
    agency: "Georgia DOT (GDOT)",
  },
  {
    hosts: ["atlantaregional.org", "www.atlantaregional.org"],
    path: /^\//,
    agency: "Atlanta Regional Commission",
  },
  {
    hosts: ["www.cobbcounty.gov", "cobbcounty.gov", "www.cobbcounty.org", "cobbcounty.org"],
    path: /transportation|splost|\/dot\//i,
    agency: "Cobb County DOT",
  },
  { hosts: ["www.kennesaw-ga.gov", "kennesaw-ga.gov"], path: /^\//, agency: "City of Kennesaw" },
  {
    hosts: ["campus.kennesaw.edu"],
    path: /^\/offices-services\/parking\//i,
    agency: "KSU Parking and Transportation",
  },
  {
    hosts: ["www.kennesaw.edu", "kennesaw.edu", "campus.kennesaw.edu"],
    path: /master-?plan|campus-planning/i,
    agency: "Kennesaw State University",
  },
];

/** The official agency a URL belongs to, or null when it is not on the list. */
export function agencyFor(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  for (const rule of AGENCIES) {
    if (!rule.hosts.includes(host)) continue;
    if (rule.exclude?.test(parsed.pathname)) continue;
    if (rule.path.test(parsed.pathname)) return rule.agency;
  }
  return null;
}

/** Each corner's streets as the pages write them. A page must name every one. */
export const CORNER_STREETS: Readonly<Record<string, readonly RegExp[]>> = {
  "chi-halsted-roosevelt": [/\bhalsted\b/i, /\broosevelt\b/i],
  "nyc-atlantic-flatbush": [/\batlantic\b/i, /\bflatbush\b/i],
  "ga-chastain-frey": [/\bchastain\b/i, /\bfrey\b/i],
  "ga-frey-skipspann": [/\bfrey\b/i, /\bskip\s+spann\b/i],
};

/** True when the text names every one of the corner's streets. */
export function namesCorner(slug: string, text: string): boolean {
  const streets = CORNER_STREETS[slug];
  return Boolean(streets?.length) && streets.every((s) => s.test(text));
}

/** One weekly search: its words, the official sites it is limited to, and its corners. */
export type CornerSearch = {
  id: string;
  query: string;
  domains: readonly string[];
  corners: readonly string[];
  /** The place, in words, for the page reader's question. */
  place: string;
};

const FREY = "Frey Road between Chastain Road and the Skip Spann Connector in Kennesaw, Georgia";
const GA_CORNERS = ["ga-chastain-frey", "ga-frey-skipspann"] as const;

// Quoted phrases return nothing together with a domain list (tried on 2026-12-18), so the
// words are plain. The two Kennesaw corners are one stretch of Frey Road and share searches.
export const SEARCHES: readonly CornerSearch[] = [
  {
    id: "nyc",
    query: "Atlantic Avenue Flatbush Avenue project",
    domains: ["nyc.gov"],
    corners: ["nyc-atlantic-flatbush"],
    place: "Atlantic Avenue and Flatbush Avenue in Brooklyn, New York",
  },
  {
    id: "chicago",
    query: "Roosevelt Road Halsted Street project",
    domains: ["chicago.gov", "data.cityofchicago.org"],
    corners: ["chi-halsted-roosevelt"],
    place: "Roosevelt Road and Halsted Street in Chicago, Illinois",
  },
  {
    id: "frey-agencies",
    query: "Frey Road Chastain Road Skip Spann Connector Kennesaw",
    domains: [
      "dot.ga.gov",
      "atlantaregional.org",
      "cobbcounty.gov",
      "cobbcounty.org",
      "kennesaw-ga.gov",
    ],
    corners: GA_CORNERS,
    place: FREY,
  },
  {
    id: "frey-ksu",
    query: "Frey Road parking transportation",
    domains: ["kennesaw.edu"],
    corners: GA_CORNERS,
    place: FREY,
  },
];

/**
 * Official pages read like a search result even when a search does not return them: the
 * pages the corner's own text already cites (src/components/CornerContext.tsx).
 */
export const KNOWN_PAGES: readonly { url: string; search: string }[] = [
  {
    url: "https://campus.kennesaw.edu/offices-services/parking/parking-information/parking-news.php",
    search: "frey-ksu",
  },
];

/** A search result worth paying to read: official, and naming one of its corners' streets. */
export function searchHit(
  search: CornerSearch,
  result: { url?: string; title?: string; description?: string },
): boolean {
  if (!result.url || !agencyFor(result.url)) return false;
  const text = `${result.title ?? ""} ${result.description ?? ""} ${result.url}`;
  return search.corners.some((slug) => (CORNER_STREETS[slug] ?? []).some((s) => s.test(text)));
}

/**
 * Text for a word-for-word comparison: markdown links kept as their words, emphasis and
 * heading marks gone, quotes and dashes made plain, case and spacing folded.
 */
export function normalize(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>\\|]/g, " ")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True when the words are the page's own: found in its text, word for word. */
export function inPage(words: string, page: string): boolean {
  const needle = normalize(words);
  return needle.length > 0 && normalize(page).includes(needle);
}

/** Credits per search of up to 10 results (Firecrawl billing, read 2026-12-18). */
export const SEARCH_COST = 2;
export const SEARCH_LIMIT = 10;
/** A PDF is read up to this many pages, each 1 more credit. */
export const PDF_PAGES = 2;

/** The most one page read can cost: 1 credit, 4 for the JSON reading, 1 per PDF page. */
export function readCost(url: string): number {
  return /\.pdf(?:$|[?#])/i.test(url) ? 5 + PDF_PAGES : 5;
}

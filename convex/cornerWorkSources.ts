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

// The corners' street names, as words: enough for a search result to be worth reading.
const STREET_WORDS: Readonly<Record<string, readonly RegExp[]>> = {
  "chi-halsted-roosevelt": [/\bhalsted\b/i, /\broosevelt\b/i],
  "nyc-atlantic-flatbush": [/\batlantic\b/i, /\bflatbush\b/i],
  "ga-chastain-frey": [/\bchastain\b/i, /\bfrey\b/i],
  "ga-frey-skipspann": [/\bfrey\b/i, /\bskip\s+spann\b/i],
};

/**
 * Each corner's streets, named as streets ("Atlantic Avenue", "Frey Rd"), so "Atlantic Ocean"
 * or "the Flatbush neighborhood" does not count. A kept page must name every one.
 */
export const CORNER_STREETS: Readonly<Record<string, readonly RegExp[]>> = {
  "chi-halsted-roosevelt": [/\bhalsted\s+(?:street|st)\b/i, /\broosevelt\s+(?:road|rd)\b/i],
  "nyc-atlantic-flatbush": [
    /\batlantic\s+(?:avenue|ave|av)\b/i,
    /\bflatbush\s+(?:avenue|ave|av)\b/i,
  ],
  "ga-chastain-frey": [/\bchastain\s+(?:road|rd)\b/i, /\bfrey\s+(?:road|rd)\b/i],
  "ga-frey-skipspann": [/\bfrey\s+(?:road|rd)\b/i, /\bskip\s+spann\b/i],
};

/** True when the words a reader sees on the page name every one of the corner's streets. */
export function namesCorner(slug: string, markdown: string): boolean {
  const streets = CORNER_STREETS[slug];
  const text = visible(markdown);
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
  return search.corners.some((slug) => (STREET_WORDS[slug] ?? []).some((s) => s.test(text)));
}

/** Markdown as a reader sees it: links as their words, link and bare addresses gone. */
function visible(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<?https?:\/\/[^\s<>]+>?/g, " ");
}

/** The visible words with marks gone and spacing folded, for storing and showing. */
export function plainText(markdown: string): string {
  return visible(markdown)
    .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]*/gm, "")
    .replace(/[*_`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Visible text folded for comparing: lower case, plain quotes and dashes, emphasis and heading
 * marks gone, spaces collapsed. Line breaks stay, as "\n", since a line edge is a sentence edge.
 */
function fold(text: string): string {
  return visible(text)
    .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]*/gm, "")
    .replace(/[*_`\\]/g, "")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .trim()
    .toLowerCase();
}

const OPENS = ".!?:;|\"'(";
const CLOSES = ".!?:;|";

// The words before index i end a sentence or a line, or are a list mark at a line's start.
function opensAt(page: string, i: number): boolean {
  let j = i - 1;
  while (j >= 0 && page[j] === " ") j--;
  if (j < 0 || page[j] === "\n" || OPENS.includes(page[j])) return true;
  if (page[j] !== "-" && page[j] !== "+") return false;
  let k = j - 1;
  while (k >= 0 && page[k] === " ") k--;
  return k < 0 || page[k] === "\n";
}

// The quote ends a sentence itself, or what follows it ends one or ends the line.
function closesAt(page: string, end: number, quote: string): boolean {
  if (/[.!?]["')]?$/.test(quote)) return true;
  let j = end;
  while (j < page.length && page[j] === " ") j++;
  return j >= page.length || page[j] === "\n" || CLOSES.includes(page[j]);
}

/**
 * True when the words are one whole sentence, line or list item of the page, word for word: the
 * quote starts where a sentence or line starts and ends where one ends, so "approved" never
 * matches inside "disapproved" and "Work will begin" never drops the "No" before it.
 */
export function quotedIn(words: string, page: string): boolean {
  const quote = fold(words).replace(/\n/g, " ");
  if (!quote) return false;
  const lines = fold(page);
  const flat = lines.replace(/\n/g, " ");
  for (let i = flat.indexOf(quote); i >= 0; i = flat.indexOf(quote, i + 1)) {
    if (opensAt(lines, i) && closesAt(lines, i + quote.length, quote)) return true;
  }
  return false;
}

/** True when the title is a whole line of the page, or the page's own title before its site name. */
export function titleOn(title: string, markdown: string, pageTitle: string): boolean {
  const want = fold(title);
  if (!want) return false;
  if (
    fold(markdown)
      .split("\n")
      .some((line) => line.trim() === want)
  )
    return true;
  return fold(pageTitle)
    .split(/ [-|] /)
    .some((part) => part.trim() === want);
}

/** Credits per search of up to 10 results (Firecrawl billing, read 2026-12-18). */
export const SEARCH_COST = 2;
export const SEARCH_LIMIT = 10;
/** A PDF is read up to this many pages, each 1 more credit. */
export const PDF_PAGES = 2;

/**
 * The most one page read can cost: 1 credit, 4 for the JSON reading, 1 per PDF page. Every read
 * is priced as a PDF, since a PDF need not have a .pdf address.
 */
export const READ_COST = 1 + 4 + PDF_PAGES;

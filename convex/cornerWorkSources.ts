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

/** A line that starts a block of its own: a list item, a numbered item, a heading or a quote. */
const BLOCK_MARK = /^[ \t]*(?:[-*+\u2022][ \t]+|\d{1,3}[.)][ \t]+|#{1,6}[ \t]+|>+[ \t]*)/;
/** A rule line (---, ***, ===) ends a block and is not text. */
const RULE_LINE = /^[ \t]*(?:[-=*_][ \t]*){3,}$/;

/** Text for comparing: emphasis marks gone, plain quotes and dashes, one space. Case kept. */
function flatten(text: string): string {
  return text
    .replace(/[*_`\\]/g, "")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** ASCII lower case, so every index stays where it was. */
function lower(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/**
 * The page's blocks as a reader sees them, each flattened: a paragraph (its lines joined, since
 * one line break in markdown or in a PDF's text is a wrap inside a sentence), a list item with
 * its indented lines, a heading, or a table row. A blank line or a rule line ends a block.
 */
function blocks(markdown: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  const end = () => {
    const block = flatten(current.join(" "));
    if (block) out.push(block);
    current = [];
  };
  for (const line of visible(markdown).split("\n")) {
    if (!line.trim() || RULE_LINE.test(line)) {
      end();
      continue;
    }
    if (/^[ \t]*\|/.test(line)) {
      end();
      current.push(line);
      end();
      continue;
    }
    const mark = BLOCK_MARK.exec(line);
    if (!mark) {
      current.push(line);
      continue;
    }
    end();
    const rest = line.slice(mark[0].length);
    if (mark[0].includes("#")) {
      // A heading is one line: what follows starts a new block.
      current.push(rest.replace(/[ \t]+#+[ \t]*$/, ""));
      end();
    } else current.push(rest);
  }
  end();
  return out;
}

/** The words a model returned, as one block: a list or heading mark it copied is dropped. */
function quoteText(words: string): string {
  return flatten(
    visible(words)
      .replace(BLOCK_MARK, "")
      .replace(/[ \t]+#+[ \t]*$/, ""),
  );
}

/**
 * True when the words are one or more whole sentences of the page, word for word, or a whole
 * block (a heading, a list item, a line of its own). The quote starts at a block's start, or
 * after a sentence's end (. ! or ? and a space), with a capital or a digit. It ends at the
 * block's end, or with its own . ! or ? followed by a space and a capital or a digit, so a
 * period in "St." or "$1.5" never ends it. So "approved" never matches inside "disapproved",
 * "Work will begin" never drops the "No" before it, and "Myth:" or a table cell never vouches
 * for the words after it.
 */
export function quotedIn(words: string, page: string): boolean {
  const quote = quoteText(words);
  if (!/^["'(]?[A-Z0-9]/.test(quote)) return false;
  const want = lower(quote);
  const ownEnd = /[.!?]["')]?$/.test(quote);
  for (const block of blocks(page)) {
    const text = lower(block);
    for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
      const after = i + want.length;
      const opens = i === 0 || /[.!?]["')]? $/.test(block.slice(Math.max(0, i - 3), i));
      const closes =
        after === block.length ||
        (ownEnd && /^ ["'(]?[A-Z0-9]/.test(block.slice(after, after + 3)));
      if (opens && closes) return true;
    }
  }
  return false;
}

/**
 * True when the title is a whole block of the page (a heading, a list item, a line of its own),
 * or the page's own title before its site name.
 */
export function titleOn(title: string, markdown: string, pageTitle: string): boolean {
  const want = lower(quoteText(title));
  if (!want) return false;
  if (blocks(markdown).some((block) => lower(block) === want)) return true;
  const [first] = lower(flatten(pageTitle)).split(/ [-|] /);
  return first === want;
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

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

// Markdown's block marks, after CommonMark. Joining two lines is the safe mistake here: it only
// makes the checks below stricter. Splitting where the page does not is what lets a quote drop a
// "No" or a caveat, so a line starts a new block only on a mark markdown itself would honour.
const FENCE = /^[ \t]{0,3}(?:```|~~~)/;
const QUOTE_MARK = /^[ \t]{0,3}>[ \t]?/;
const HEADING = /^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/;
const BULLET = /^[ \t]{0,3}[-*+\u2022][ \t]+/;
const NUMBERED = /^[ \t]{0,3}(\d{1,9})[.)][ \t]+/;
const THEMATIC = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT = /^[ \t]{0,3}(?:=+|-+)[ \t]*$/;
const INDENTED = /^(?: {4}|\t)/;
const TABLE_DELIMITER = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;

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

/** A heading's text: its closing marks gone. */
function headingText(rest: string): string {
  return rest.replace(/(?:^|[ \t]+)#+[ \t]*$/, "");
}

/**
 * The page's blocks as a reader sees them, each flattened: a paragraph (its lines joined, since
 * one line break in markdown or in a PDF's text is a wrap inside a sentence), a list item with
 * its following lines, a heading, or a table row. A table row is kept between bars, so no
 * sentence opens or closes at a cell's edge. Code (fenced, or indented after a blank line) is
 * not text. A block quote's marks are dropped and its lines read as text.
 */
function blocks(markdown: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  type Kind = "none" | "para" | "item" | "table";
  let kind: Kind = "none";
  let numbered = false;
  // The kind of the block that ended last, read through a function since end() sets it.
  let lastKind: Kind = "none";
  const afterItem = () => lastKind === "item";
  let fenced = false;
  const end = () => {
    const block = flatten(current.join(" "));
    if (block) out.push(block);
    current = [];
    if (kind !== "none") lastKind = kind;
    kind = "none";
  };
  const row = (line: string) => {
    const cells = flatten(line.replace(/^[ \t]*\|/, "").replace(/\|[ \t]*$/, ""));
    out.push(`| ${cells} |`);
  };
  for (const raw of visible(markdown).split("\n")) {
    if (FENCE.test(raw)) {
      end();
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    let line = raw;
    while (QUOTE_MARK.test(line)) line = line.replace(QUOTE_MARK, "");
    if (!line.trim()) {
      end();
      continue;
    }
    if (kind === "table") {
      if (line.includes("|")) {
        row(line);
        continue;
      }
      kind = "none";
    }
    if (kind === "none" && INDENTED.test(line) && !afterItem()) continue;
    if (kind === "para" && current.length === 1 && TABLE_DELIMITER.test(line)) {
      if (current[0]!.includes("|")) {
        row(current[0]!);
        current = [];
        kind = "table";
        continue;
      }
    }
    if (THEMATIC.test(line) || (kind === "para" && SETEXT.test(line))) {
      end();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      end();
      current.push(headingText(line.slice(heading[0].length)));
      end();
      continue;
    }
    const bullet = BULLET.exec(line);
    const number = NUMBERED.exec(line);
    // A numbered line breaks a paragraph only as "1.", or as the next item of a numbered list,
    // so "through June\n15. Repairs" stays one sentence.
    const item: RegExpExecArray | null =
      bullet ??
      (number && (current.length === 0 || number[1] === "1" || (kind === "item" && numbered))
        ? number
        : null);
    if (item) {
      end();
      numbered = item === number;
      const rest = line.slice(item[0].length);
      const nested = HEADING.exec(rest);
      if (nested) {
        current.push(headingText(rest.slice(nested[0].length)));
        kind = "item";
        end();
        continue;
      }
      current.push(rest);
      kind = "item";
      continue;
    }
    if (kind === "none") kind = "para";
    current.push(line);
  }
  end();
  return out;
}

/** The words a model returned, as one block: a quote, list or heading mark it copied is dropped. */
function quoteText(words: string): string {
  return flatten(
    headingText(
      visible(words).replace(
        /^(?:[ \t]{0,3}>[ \t]?)*(?:[ \t]{0,3}(?:[-*+\u2022]|\d{1,9}[.)])[ \t]+)?(?:#{1,6}[ \t]+)?/,
        "",
      ),
    ),
  );
}

/** Words whose period never ends a sentence: streets, titles, months, days, a.m. and the like. */
const ABBREVIATIONS = new Set(
  (
    "st rd ave av blvd dr ln hwy pkwy pky ct pl sq mt ft ste rte expy fwy jct cir ter trl " +
    "no nos vs etc approx dept inc co corp ltd jr sr mr mrs ms prof gov sen rep gen hon " +
    "jan feb mar apr jun jul aug sep sept oct nov dec mon tue tues wed thu thur thurs fri sat sun " +
    "a.m p.m u.s u.s.a e.g i.e ne nw se sw est fig"
  ).split(" "),
);

/** True when the period at `dot` closes an abbreviation or an initial, not a sentence. */
function abbreviationAt(text: string, dot: number): boolean {
  const word = /([A-Za-z]+(?:\.[A-Za-z]+)*)$/.exec(text.slice(0, dot))?.[1];
  return word !== undefined && (word.length === 1 || ABBREVIATIONS.has(lower(word)));
}

/**
 * True when the words are one or more whole sentences of the page, word for word, or a whole
 * block (a heading, a list item, a paragraph). The quote starts at a block's start, or where the
 * page's own sentence starts: after . ! or ? and a space, at a capital or a digit on the page,
 * and never after an abbreviation's period ("St.", "a.m."). It ends at the block's end, or with
 * its own . ! or ? followed by a space and a capital or a digit, never at an abbreviation's
 * period or a number's point. So "approved" never matches inside "disapproved", "Work will
 * begin" never drops the "No" before it, and "Myth:" or a table cell never vouches for the
 * words after it.
 */
export function quotedIn(words: string, page: string): boolean {
  const quote = quoteText(words);
  if (!/^["'(]?[A-Z0-9]/.test(quote)) return false;
  const want = lower(quote);
  const stop = /([.!?])["')]?$/.exec(quote);
  const ownEnd =
    stop !== null && !(stop[1] === "." && abbreviationAt(quote, quote.length - stop[0].length));
  for (const block of blocks(page)) {
    const text = lower(block);
    for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
      const after = i + want.length;
      const before = /([.!?])["')]? $/.exec(block.slice(Math.max(0, i - 3), i));
      const opens =
        i === 0 ||
        (before !== null &&
          /^["'(]?[A-Z0-9]/.test(block.slice(i, i + 2)) &&
          !(before[1] === "." && abbreviationAt(block, i - before[0].length)));
      const closes =
        after === block.length ||
        (ownEnd && /^ ["'(]?[A-Z0-9]/.test(block.slice(after, after + 3)));
      if (opens && closes) return true;
    }
  }
  return false;
}

/** Words that name a site in a page's title, after its last " - " or " | ". */
const SITE_NAME =
  /\b(?:dot|gov|city|county|department|transportation|commission|regional|university|kennesaw|ksu|chicago|nyc|new york|georgia|cobb|portal|vision zero)\b|\.(?:gov|org|edu|com|us)\b/i;

/**
 * True when the title is a whole block of the page (a heading, a list item, a paragraph), or the
 * page's own title, alone or followed by one site name ("Fast Buses - NYC DOT"). Words after the
 * title that are not a site name ("- Cancelled") may change it, so they refuse it.
 */
export function titleOn(title: string, markdown: string, pageTitle: string): boolean {
  const want = lower(quoteText(title));
  if (!want) return false;
  if (blocks(markdown).some((block) => lower(block) === want)) return true;
  const parts = lower(flatten(pageTitle)).split(/ [-|] /);
  if (parts[0] !== want) return false;
  return parts.length === 1 || (parts.length === 2 && SITE_NAME.test(parts[1]!));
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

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
    // GDOT's document library: project handouts for public meetings. PublicOutreachTemp holds
    // copies of the same files, so only one of each is paid for.
    hosts: ["mydocs.dot.ga.gov"],
    path: /^\/publicoutreach\//i,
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

// Quoted phrases, and site: in the words, return nothing together with a domain list (tried on
// 2026-12-18), so the words are plain. The two Kennesaw corners are one stretch of Frey Road and
// share searches. A run stops at its budget, so the search most likely to find a page is first.
// A domain list does not reach a site's other hosts: GDOT's documents need their own.
export const SEARCHES: readonly CornerSearch[] = [
  {
    id: "frey-gdot",
    query: "Skip Spann Connector Frey Road Chastain Road",
    domains: ["mydocs.dot.ga.gov"],
    corners: GA_CORNERS,
    place: FREY,
  },
  {
    id: "nyc",
    query: "Atlantic Avenue Flatbush Avenue project",
    domains: ["nyc.gov"],
    corners: ["nyc-atlantic-flatbush"],
    place: "Atlantic Avenue and Flatbush Avenue in Brooklyn, New York",
  },
  {
    id: "chicago",
    query: "Roosevelt Halsted",
    domains: ["chicago.gov", "data.cityofchicago.org"],
    corners: ["chi-halsted-roosevelt"],
    place: "Roosevelt Road and Halsted Street in Chicago, Illinois",
  },
  {
    id: "chicago-vision-zero",
    query: "Vision Zero Halsted Roosevelt",
    domains: ["chicago.gov"],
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

/** Words for comparing a sentence with a title: case, marks and spacing gone. */
function bare(text: string): string {
  return lower(flatten(text))
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when a row's sentence says something its title does not: it is not the title, nor a
 * piece of it, and it names one of the corner's streets or the project by its title.
 */
export function sentenceSays(slug: string, title: string, sentence: string): boolean {
  const said = bare(sentence);
  const named = bare(title);
  if (!said || named.includes(said)) return false;
  if ((STREET_WORDS[slug] ?? []).some((s) => s.test(sentence))) return true;
  return named.length > 0 && ` ${said} `.includes(` ${named} `);
}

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

// Markdown's block marks, after CommonMark. Joining two lines is the safe mistake here: it only
// makes the checks below stricter. Splitting where the page does not is what lets a quote drop a
// "No" or a caveat, so a line starts a new block only on a mark markdown itself would honour.
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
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
 * sentence opens or closes at a cell's edge. Code (fenced, or indented outside a list) is not
 * text. A block quote's marks are dropped and its lines read as text. Where markdown would split
 * but a wrapped line could not be told apart from it (a list mark, a rule, a fence, a line that
 * only held a picture or an address), the lines stay joined.
 */
function blocks(markdown: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let kind: "none" | "para" | "item" | "table" = "none";
  // The list a following line may continue: kept across blank lines, closed by other text.
  let list: "none" | "bullet" | "numbered" = "none";
  let lastNumber = 0;
  let fence: { mark: string; length: number } | null = null;
  const end = () => {
    const block = flatten(current.join(" "));
    if (block) out.push(block);
    current = [];
    kind = "none";
  };
  const row = (line: string) => {
    const cells = flatten(line.replace(/^[ \t]*\|/, "").replace(/\|[ \t]*$/, ""));
    out.push(`| ${cells} |`);
  };
  for (const raw of markdown.split("\n")) {
    const fenceLine = FENCE.exec(raw);
    if (fence) {
      // Only the same mark, at least as long, with nothing after it, closes the code.
      if (
        fenceLine &&
        fenceLine[1]![0] === fence.mark &&
        fenceLine[1]!.length >= fence.length &&
        !fenceLine[2]!.trim()
      )
        fence = null;
      continue;
    }
    if (fenceLine && !(fenceLine[1]![0] === "`" && fenceLine[2]!.includes("`"))) {
      fence = { mark: fenceLine[1]![0]!, length: fenceLine[1]!.length };
      continue;
    }
    let quoted = raw;
    while (QUOTE_MARK.test(quoted)) quoted = quoted.replace(QUOTE_MARK, "");
    if (!quoted.trim()) {
      end();
      continue;
    }
    const line = visible(quoted);
    if (!line.trim()) continue;
    if (kind === "table") {
      if (![HEADING, BULLET, NUMBERED, THEMATIC].some((mark) => mark.test(line))) {
        row(line);
        continue;
      }
      kind = "none";
    }
    if (kind === "none" && INDENTED.test(line)) {
      if (list === "none") continue;
      kind = "item";
      current.push(line);
      continue;
    }
    if (kind === "para" && current.length === 1 && TABLE_DELIMITER.test(line)) {
      if (current[0]!.includes("|")) {
        row(current[0]!);
        current = [];
        kind = "table";
        continue;
      }
    }
    if (kind === "para" && SETEXT.test(line)) {
      end();
      continue;
    }
    if (THEMATIC.test(line)) {
      if (kind !== "para") {
        end();
        list = "none";
      }
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      end();
      list = "none";
      current.push(headingText(line.slice(heading[0].length)));
      end();
      continue;
    }
    // A list mark never splits a paragraph, and a list goes on only with its own kind of mark,
    // numbered in order, so "December\n1. After that" and "June\n15. Repairs" stay joined.
    const bullet = BULLET.exec(line);
    const number = NUMBERED.exec(line);
    let item: RegExpExecArray | null = null;
    if (kind === "none" || (kind === "item" && list === "bullet")) item = bullet;
    if (
      !item &&
      number &&
      (kind === "none" ||
        (kind === "item" && list === "numbered" && Number(number[1]) === lastNumber + 1))
    )
      item = number;
    if (item) {
      end();
      list = item === number ? "numbered" : "bullet";
      if (item === number) lastNumber = Number(number[1]);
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
    if (kind === "none") {
      kind = "para";
      list = "none";
    }
    current.push(line);
  }
  end();
  return out;
}

/**
 * The words a model returned, as one block: a quote, list or heading mark it copied is dropped.
 * This is the text that is checked against the page, and the text a row shows.
 */
export function quoteText(words: string): string {
  return flatten(
    headingText(
      visible(words).replace(
        /^(?:[ \t]{0,3}>[ \t]?)*(?:[ \t]{0,3}(?:[-*+\u2022]|\d{1,9}[.)])[ \t]+)?(?:#{1,6}[ \t]+)?/,
        "",
      ),
    ),
  );
}

/** A sentence's first characters: an opening mark, then a capital or a digit. */
const STARTS = /^["'(]?[A-Z0-9]/;

/** Words whose period never ends a sentence: streets, titles, months, days, a.m. and the like. */
const ABBREVIATIONS = new Set(
  (
    "st rd ave av blvd dr ln hwy pkwy pky ct pl sq mt ft ste rte expy fwy jct cir ter trl " +
    "no nos vs etc approx dept inc co corp ltd jr sr mr mrs ms prof gov sen rep gen hon " +
    "jan feb mar apr jun jul aug sep sept oct nov dec mon tue tues wed thu thur thurs fri sat sun " +
    "a.m p.m u.s u.s.a e.g i.e ne nw se sw est fig al ga ill ny n.y s.r u.s.c"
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
  if (!STARTS.test(quote)) return false;
  const want = lower(quote);
  const stop = /([.!?])["')]?$/.exec(quote);
  const ownEnd =
    stop !== null && !(stop[1] === "." && abbreviationAt(quote, quote.length - stop[0].length));
  for (const block of blocks(page)) {
    const text = lower(block);
    for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
      const after = i + want.length;
      const before = /([.!?])["')]? $/.exec(block.slice(Math.max(0, i - 3), i));
      // The page's own text opens with a capital or a digit, at a block's start too, so a
      // lowercase line that goes on from "It is false that" never reads as a sentence.
      const opens =
        STARTS.test(block.slice(i, i + 2)) &&
        (i === 0 ||
          (before !== null && !(before[1] === "." && abbreviationAt(block, i - before[0].length))));
      const closes =
        after === block.length ||
        (ownEnd && /^ ["'(]?[A-Z0-9]/.test(block.slice(after, after + 3)));
      if (opens && closes) return true;
    }
  }
  return false;
}

/** The words a site name in a page's title is made of, after its " - " or " | ". */
const SITE_WORDS = new Set(
  (
    "dot cdot gdot nycdot gov city county department dept of the and transportation commission " +
    "regional university state kennesaw ksu chicago nyc new york georgia ga cobb portal data " +
    "vision zero atlanta arc official website"
  ).split(" "),
);
const SITE_ADDRESS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:gov|org|edu|com|us)$/;

/** True when every word is a site name's word: "Cobb County", "NYC DOT", "nyc.gov". */
function siteName(text: string): boolean {
  const words = text.split(/[\s,&]+/).filter(Boolean);
  return words.length > 0 && words.every((w) => SITE_WORDS.has(w) || SITE_ADDRESS.test(w));
}

/**
 * True when the title is a whole block of the page (a heading, a list item, a paragraph), or the
 * page's own title, alone or followed by a site name ("Fast Buses - NYC DOT"). Any other word
 * after the title ("- Cancelled by Cobb County") may change it, so it refuses the title. The
 * page's own text must open with a capital or a digit, as in quotedIn.
 */
export function titleOn(title: string, markdown: string, pageTitle: string): boolean {
  const want = lower(quoteText(title));
  if (!want) return false;
  if (blocks(markdown).some((block) => STARTS.test(block) && lower(block) === want)) return true;
  const page = flatten(pageTitle);
  if (!STARTS.test(page)) return false;
  const parts = lower(page).split(/ [-|] /);
  if (parts[0] !== want) return false;
  return parts.length === 1 || (parts.length === 2 && siteName(parts[1]!));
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

import { convexTest } from "convex-test";
import firecrawl from "@firecrawl/firecrawl-convex/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import crons from "./crons";
import schema from "./schema";
import { modules } from "./test.setup";
import { CORNER_WORK_CRON_CREDITS, CORNER_WORK_WEEK_CAP, judgePage } from "./cornerWork";
import { SEARCHES } from "./cornerWorkSources";

const NYC_PAGE = "https://www.nyc.gov/html/dot/html/pr2026/nyc-dot-flatbush.shtml";
const NYC_PDF =
  "https://www.nyc.gov/html/dot/downloads/pdf/atlantic-ave-flatbush-ave-study-2016.pdf";
const COUNCIL = "https://council.nyc.gov/crystal-hudson/aamup/";
const NYC_ABOUT = "https://www.nyc.gov/html/dot/html/about/about.shtml";
const GEOPI = "https://www.dot.ga.gov/applications/geopi/Pages/Search.aspx?ProjectID=0017934";
const GDOT_BIO = "https://www.dot.ga.gov/GDOT/Pages/viewbio.aspx?postID=1257";
const COBBLINC = "https://campus.kennesaw.edu/offices-services/parking/cobblinc.php";
const KSU_NEWS =
  "https://campus.kennesaw.edu/offices-services/parking/parking-information/parking-news.php";

const NYC_TITLE = "Fast Buses: NYC DOT Begins Reconstruction of Flatbush Avenue";
const NYC_SENTENCE =
  "NYC DOT today began rebuilding Flatbush Avenue between Grand Army Plaza and Atlantic Avenue with center-running bus lanes.";
const KSU_TITLE = "Frey Road Framework Agreement";
const KSU_SENTENCE =
  "KSU has a framework agreement to address traffic operations and pedestrian safety along Frey Road, between Chastain Road and the Skip Spann Connector.";

type Page = {
  markdown: string;
  json: unknown;
  credits?: number;
  statusCode?: number;
  finalUrl?: string;
};

const PAGES: Record<string, Page> = {
  [NYC_PAGE]: {
    markdown: `# ${NYC_TITLE}\n\n${NYC_SENTENCE}\n\nThe work runs into the fall.`,
    json: { aboutThisPlace: true, title: NYC_TITLE, sentence: NYC_SENTENCE },
  },
  [COBBLINC]: {
    markdown: "## CobbLinc\n\nFrom Kennesaw Campus: Board at the Frey Road CobbLinc stop.",
    json: { aboutThisPlace: false, title: "", sentence: "" },
  },
  [KSU_NEWS]: {
    markdown: `# Parking and Transportation News\n\n## ${KSU_TITLE}\n\n${KSU_SENTENCE}\n\nMore buses run this fall.`,
    json: { aboutThisPlace: true, title: KSU_TITLE, sentence: KSU_SENTENCE },
  },
};

const RESULTS: Record<string, { url: string; title: string; description?: string }[]> = {
  nyc: [
    { url: NYC_PAGE, title: NYC_TITLE },
    { url: COUNCIL, title: "Atlantic Avenue Mixed Use Plan (AAMUP)" },
    { url: NYC_ABOUT, title: "About NYC DOT" },
  ],
  chicago: [],
  "chicago-vision-zero": [],
  "frey-gdot": [],
  "frey-agencies": [
    { url: GEOPI, title: "GeoPI GeoPI", description: "Frey Road project" },
    { url: GDOT_BIO, title: "viewbio", description: "Georgia Department of Transportation." },
  ],
  "frey-ksu": [{ url: COBBLINC, title: "CobbLinc", description: "Board at the Frey Road stop." }],
};

type Body = {
  url?: string;
  query?: string;
  limit?: number;
  includeDomains?: string[];
  parsers?: unknown;
  proxy?: string;
};
type Call = { path: string; body: Body };

/** Stubs Firecrawl's API. Each search is told apart by its query words. */
function stubFirecrawl(
  opts: {
    pages?: Record<string, Page>;
    results?: typeof RESULTS;
    status?: number;
    searchStatus?: number;
  } = {},
): Call[] {
  const pages = opts.pages ?? PAGES;
  const results = opts.results ?? RESULTS;
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(String(init.body ?? "{}")) as Body;
      const query = body.query ?? "";
      calls.push({ path, body });
      if (opts.status)
        return new Response(JSON.stringify({ success: false, error: "Insufficient credits" }), {
          status: opts.status,
        });
      if (path === "/v2/search" && opts.searchStatus)
        return new Response(JSON.stringify({ success: false, error: "Bad request" }), {
          status: opts.searchStatus,
        });
      if (path === "/v2/search") {
        const id = query.startsWith("Atlantic")
          ? "nyc"
          : query.startsWith("Roosevelt")
            ? "chicago"
            : query.startsWith("Vision Zero")
              ? "chicago-vision-zero"
              : query.startsWith("Skip Spann")
                ? "frey-gdot"
                : query.includes("parking")
                  ? "frey-ksu"
                  : "frey-agencies";
        return Response.json({ success: true, data: { web: results[id] ?? [] } });
      }
      if (path === "/v2/scrape") {
        const page = pages[body.url ?? ""];
        if (!page) return new Response("{}", { status: 404 });
        return Response.json({
          success: true,
          data: {
            markdown: page.markdown,
            json: page.json,
            metadata: {
              creditsUsed: page.credits ?? 5,
              statusCode: page.statusCode ?? 200,
              ...(page.finalUrl ? { url: page.finalUrl } : {}),
            },
          },
        });
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

function setup() {
  const t = convexTest(schema, modules);
  firecrawl.register(t);
  return t;
}

const reads = (calls: Call[]) =>
  calls.filter((c) => c.path === "/v2/scrape").map((c) => c.body.url);
const FILL = { budget: 100, weekCap: 300 };
const DAY = 24 * 3600_000;

/** A past refresh, finished unless the test says otherwise. */
function pastRun(
  t: ReturnType<typeof setup>,
  run: { ago: number; spent: number; reserved?: number; open?: boolean },
) {
  const startedAt = Date.now() - run.ago;
  return t.run((ctx) =>
    ctx.db.insert("cornerWorkRuns", {
      startedAt,
      ...(run.open ? {} : { finishedAt: startedAt + 60_000 }),
      budget: 25,
      reserved: run.reserved ?? run.spent,
      spent: run.spent,
      searches: 4,
      pagesRead: 3,
      kept: 1,
      outcome: run.open ? "running" : "done",
      corners: [],
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("FIRECRAWL_API_KEY", "fc-test-key-not-real");
  vi.stubEnv("SW_PAUSE", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cornerWork.refresh", () => {
  it("keeps official pages that name the corner, in their own words, with the agency from the URL", async () => {
    const t = setup();
    const calls = stubFirecrawl();
    const run = await t.action(internal.cornerWork.refresh, FILL);
    expect(run.outcome).toBe("done");

    const nyc = await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" });
    expect(nyc.checkedAt).toEqual(expect.any(Number));
    expect(nyc.rows).toEqual([
      {
        title: NYC_TITLE,
        agency: "NYC DOT",
        sentence: NYC_SENTENCE,
        url: NYC_PAGE,
        fetchedAt: expect.any(Number),
      },
    ]);
    for (const slug of ["ga-chastain-frey", "ga-frey-skipspann"]) {
      const ga = await t.query(api.cornerWork.list, { slug });
      expect(ga.rows.map((r) => [r.title, r.agency, r.url])).toEqual([
        [KSU_TITLE, "KSU Parking and Transportation", KSU_NEWS],
      ]);
    }
    // Searched, and nothing found: the panel says so.
    expect(await t.query(api.cornerWork.list, { slug: "chi-halsted-roosevelt" })).toEqual({
      checkedAt: expect.any(Number),
      rows: [],
    });

    // Paid reads only: no off-list page, no page naming none of the streets, no GeoPI.
    expect(reads(calls).sort()).toEqual([COBBLINC, KSU_NEWS, NYC_PAGE].sort());
    // Each search is limited to its official sites.
    const searches = calls.filter((c) => c.path === "/v2/search");
    expect(searches).toHaveLength(SEARCHES.length);
    for (const s of searches) {
      expect(s.body.limit).toBe(10);
      expect(s.body.includeDomains?.length).toBeGreaterThan(0);
    }
    expect(run.spent).toBe(SEARCHES.length * 2 + 3 * 5);
  });

  it("keeps nothing the page does not say: an invented title or sentence drops the row", async () => {
    const t = setup();
    const shell = "- [Projects](https://www.dot.ga.gov/x#)\n- [Bridges](https://www.dot.ga.gov/y#)";
    const calls = stubFirecrawl({
      pages: {
        ...PAGES,
        [NYC_PAGE]: {
          markdown: shell,
          json: {
            aboutThisPlace: true,
            title: "Atlantic Avenue and Flatbush Avenue Intersection Improvement",
            sentence: "This project improves the Atlantic Avenue and Flatbush Avenue crossing.",
          },
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).toContain(NYC_PAGE);
    expect((await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows).toEqual(
      [],
    );
    const logged = await t.run((ctx) =>
      ctx.db
        .query("cornerWorkPages")
        .withIndex("by_url", (q) => q.eq("url", NYC_PAGE))
        .unique(),
    );
    expect(logged).toMatchObject({ kept: [], reason: "title not on the page" });
  });

  it("drops a row whose words rate or rank the corner", async () => {
    const t = setup();
    const rated = `${NYC_SENTENCE.slice(0, -1)}, one of the most dangerous crossings in Brooklyn.`;
    stubFirecrawl({
      pages: {
        ...PAGES,
        [NYC_PAGE]: {
          markdown: `# ${NYC_TITLE}\n\n${rated}`,
          json: { aboutThisPlace: true, title: NYC_TITLE, sentence: rated },
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect((await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows).toEqual(
      [],
    );
  });

  it("needs both of the corner's streets on the page", async () => {
    const t = setup();
    const one = "NYC DOT today began rebuilding Flatbush Avenue from Grand Army Plaza southward.";
    stubFirecrawl({
      pages: {
        ...PAGES,
        [NYC_PAGE]: {
          markdown: `# ${NYC_TITLE}\n\n${one}`,
          json: { aboutThisPlace: true, title: NYC_TITLE, sentence: one },
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect((await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows).toEqual(
      [],
    );
  });

  it("never pays to read the same page twice", async () => {
    const t = setup();
    stubFirecrawl();
    await t.action(internal.cornerWork.refresh, FILL);
    const calls = stubFirecrawl();
    const again = await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).toEqual([]);
    expect(again.spent).toBe(SEARCHES.length * 2);
    expect(
      (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows,
    ).toHaveLength(1);
  });

  it("stops before a search or a read could pass the run's budget", async () => {
    const t = setup();
    const calls = stubFirecrawl();
    // 2 for GDOT's documents, 2 and 5 for New York's search and read, then 2 for each of the
    // next three searches: the sixth search would pass 16.
    const run = await t.action(internal.cornerWork.refresh, { budget: 16, weekCap: 300 });
    expect(run).toMatchObject({ outcome: "budget", spent: 15 });
    expect(calls.filter((c) => c.path === "/v2/search")).toHaveLength(5);
    expect(reads(calls)).toEqual([NYC_PAGE]);
    // A corner whose search never ran is not "checked".
    expect((await t.query(api.cornerWork.list, { slug: "ga-chastain-frey" })).checkedAt).toBeNull();
    expect(
      (await t.query(api.cornerWork.list, { slug: "chi-halsted-roosevelt" })).checkedAt,
    ).toEqual(expect.any(Number));
  });

  it("keeps the runs of the last six days under the cap", async () => {
    const t = setup();
    await pastRun(t, { ago: 2 * DAY, spent: CORNER_WORK_WEEK_CAP - 1 });
    const calls = stubFirecrawl();
    const run = await t.action(internal.cornerWork.refresh, { budget: CORNER_WORK_CRON_CREDITS });
    expect(run).toMatchObject({ outcome: "week cap", spent: 0 });
    expect(calls).toEqual([]);
  });

  it("lets each weekly cron run see past the last one, but not past a run six days back", async () => {
    const t = setup();
    // A run a few seconds over six days ago, as last week's cron is, filled the cap.
    await pastRun(t, { ago: 6 * DAY + 5_000, spent: CORNER_WORK_WEEK_CAP - 1 });
    stubFirecrawl();
    const run = await t.action(internal.cornerWork.refresh, { budget: CORNER_WORK_CRON_CREDITS });
    expect(run.outcome).not.toBe("week cap");
    expect(run.spent).toBeLessThanOrEqual(CORNER_WORK_CRON_CREDITS);

    const t2 = setup();
    await pastRun(t2, { ago: 6 * DAY - 60_000, spent: CORNER_WORK_WEEK_CAP - 1 });
    const calls = stubFirecrawl();
    expect(
      await t2.action(internal.cornerWork.refresh, { budget: CORNER_WORK_CRON_CREDITS }),
    ).toMatchObject({ outcome: "week cap", spent: 0 });
    expect(calls).toEqual([]);
  });

  it("refuses a second refresh while one runs, so two can never pass the cap together", async () => {
    const t = setup();
    const calls = stubFirecrawl();
    const runs = await Promise.all([
      t.action(internal.cornerWork.refresh, { budget: CORNER_WORK_WEEK_CAP }),
      t.action(internal.cornerWork.refresh, { budget: CORNER_WORK_WEEK_CAP }),
    ]);
    expect(runs.map((r) => r.outcome).sort()).toEqual(["busy", "done"]);
    expect(runs.reduce((sum, r) => sum + r.spent, 0)).toBeLessThanOrEqual(CORNER_WORK_WEEK_CAP);
    const read = reads(calls);
    expect(new Set(read).size).toBe(read.length);
  });

  it("counts a run that never finished at its whole reservation", async () => {
    const t = setup();
    // Started an hour ago, reserved 25 credits, and stopped without a word: its spend is unknown.
    await pastRun(t, { ago: 3600_000, spent: 0, reserved: 25, open: true });
    const calls = stubFirecrawl();
    const run = await t.action(internal.cornerWork.refresh, { budget: 25 });
    expect(run.spent).toBeLessThanOrEqual(CORNER_WORK_WEEK_CAP - 25);
    expect(reads(calls)).toEqual([]);
  });

  it("sends nothing for a budget or cap that is not a finite number", async () => {
    const t = setup();
    const calls = stubFirecrawl();
    for (const args of [
      { budget: Number.NaN },
      { budget: Number.POSITIVE_INFINITY, weekCap: Number.NaN },
      { budget: -5 },
    ]) {
      expect((await t.action(internal.cornerWork.refresh, args)).spent).toBe(0);
    }
    expect(calls).toEqual([]);
  });

  it("sends nothing while SW_PAUSE is set", async () => {
    vi.stubEnv("SW_PAUSE", "1");
    const t = setup();
    const calls = stubFirecrawl();
    const run = await t.action(internal.cornerWork.refresh, FILL);
    expect(run).toMatchObject({ outcome: "paused", spent: 0 });
    expect(calls).toEqual([]);
  });

  it("stops at once when Firecrawl says the credits are gone", async () => {
    const t = setup();
    const calls = stubFirecrawl({ status: 402 });
    const run = await t.action(internal.cornerWork.refresh, FILL);
    expect(run.outcome).toBe("out of credits");
    expect(calls).toHaveLength(1);
    expect(
      (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).checkedAt,
    ).toBeNull();
  });

  it("counts a failed read at its worst case, and reads the page again next time", async () => {
    const t = setup();
    const rest = Object.fromEntries(Object.entries(PAGES).filter(([url]) => url !== NYC_PAGE));
    const calls = stubFirecrawl({ pages: rest });
    const run = await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).toContain(NYC_PAGE);
    // The failed read counts at its worst case; the two that worked at what they cost.
    expect(run.spent).toBe(SEARCHES.length * 2 + 7 + 2 * 5);
    // Not "nothing found": the page was never read.
    expect(await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).toEqual({
      checkedAt: null,
      rows: [],
    });
    const again = stubFirecrawl();
    await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(again)).toEqual([NYC_PAGE]);
    expect(
      (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows,
    ).toHaveLength(1);
  });

  it("counts a search that failed, since Firecrawl may have charged it", async () => {
    const t = setup();
    stubFirecrawl({ searchStatus: 400 });
    const run = await t.action(internal.cornerWork.refresh, FILL);
    expect(run).toMatchObject({ outcome: "error", spent: 2, searches: 1 });
  });

  it("treats a page the agency site failed to serve as unread, gives up on it after two tries, and never calls its corner checked", async () => {
    const t = setup();
    const broken = { ...PAGES, [NYC_PAGE]: { ...PAGES[NYC_PAGE], statusCode: 500 } };
    for (const attempt of [1, 2]) {
      const calls = stubFirecrawl({ pages: broken });
      await t.action(internal.cornerWork.refresh, FILL);
      expect(reads(calls), `attempt ${attempt}`).toContain(NYC_PAGE);
      expect(
        (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).checkedAt,
      ).toBeNull();
    }
    const calls = stubFirecrawl({ pages: broken });
    await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).not.toContain(NYC_PAGE);
    // Not read is not "nothing found": the corner still says it was not checked.
    expect(await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).toEqual({
      checkedAt: null,
      rows: [],
    });
  });

  it("keeps no row for a page that moved off the agency's site", async () => {
    const t = setup();
    stubFirecrawl({
      pages: { ...PAGES, [NYC_PAGE]: { ...PAGES[NYC_PAGE], finalUrl: COUNCIL } },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect((await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows).toEqual(
      [],
    );
    const logged = await t.run((ctx) =>
      ctx.db
        .query("cornerWorkPages")
        .withIndex("by_url", (q) => q.eq("url", NYC_PAGE))
        .unique(),
    );
    expect(logged).toMatchObject({ kept: [], reason: "left the agency site" });
  });

  it("stores the words a reader sees, never link addresses or marks", async () => {
    const t = setup();
    const linked = NYC_SENTENCE.replace("Flatbush Avenue", "[Flatbush Avenue](https://x.test/f)");
    stubFirecrawl({
      pages: {
        ...PAGES,
        [NYC_PAGE]: {
          markdown: `# **${NYC_TITLE}**\n\n${linked}`,
          json: { aboutThisPlace: true, title: `**${NYC_TITLE}**`, sentence: linked },
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    const [row] = (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows;
    expect(row).toMatchObject({ title: NYC_TITLE, sentence: NYC_SENTENCE });
  });

  it("asks for the basic proxy, so no read costs more than its worst case", async () => {
    const t = setup();
    const calls = stubFirecrawl();
    await t.action(internal.cornerWork.refresh, FILL);
    const scrapes = calls.filter((c) => c.path === "/v2/scrape");
    expect(scrapes.length).toBeGreaterThan(0);
    for (const c of scrapes) expect(c.body.proxy).toBe("basic");
  });

  it("reads a PDF two pages at most, and counts it at its worst case before reading", async () => {
    const t = setup();
    const calls = stubFirecrawl({
      results: {
        ...RESULTS,
        nyc: [{ url: NYC_PDF, title: "ATLANTIC AVE/FLATBUSH AVE - NYC.gov" }],
      },
      pages: {
        ...PAGES,
        [NYC_PDF]: {
          markdown: `# ${NYC_TITLE}\n\n${NYC_SENTENCE}`,
          json: { aboutThisPlace: true, title: NYC_TITLE, sentence: NYC_SENTENCE },
          credits: 7,
        },
      },
    });
    // 2 for the search, then the PDF's worst case of 7 does not fit in 8.
    const short = await t.action(internal.cornerWork.refresh, { budget: 8, weekCap: 300 });
    expect(reads(calls)).toEqual([]);
    expect(short.outcome).toBe("budget");

    const calls2 = stubFirecrawl({
      results: {
        ...RESULTS,
        nyc: [{ url: NYC_PDF, title: "ATLANTIC AVE/FLATBUSH AVE - NYC.gov" }],
      },
      pages: {
        ...PAGES,
        [NYC_PDF]: {
          markdown: `# ${NYC_TITLE}\n\n${NYC_SENTENCE}`,
          json: { aboutThisPlace: true, title: NYC_TITLE, sentence: NYC_SENTENCE },
          credits: 7,
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    const pdfRead = calls2.find((c) => c.path === "/v2/scrape" && c.body.url === NYC_PDF);
    expect(pdfRead?.body.parsers).toEqual([{ type: "pdf", maxPages: 2 }]);
  });
});

describe("cornerWork.list", () => {
  it("shows the newest rows when a corner has more than it can show", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      for (let i = 1; i <= 7; i++)
        await ctx.db.insert("cornerWork", {
          slug: "nyc-atlantic-flatbush",
          url: `https://www.nyc.gov/html/dot/html/p${i}.shtml`,
          title: `Project ${i}`,
          agency: "NYC DOT",
          sentence: "Work goes on along Atlantic Avenue.",
          fetchedAt: i,
        });
    });
    const titles = (await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).rows.map(
      (r) => r.title,
    );
    expect(titles).toHaveLength(6);
    expect(titles).toContain("Project 7");
    expect(titles).not.toContain("Project 1");
  });

  it("shows no row whose sentence only repeats its title, even one stored before that rule", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("cornerWork", {
        slug: "nyc-atlantic-flatbush",
        url: NYC_PDF,
        title: "COMPREHENSIVE SAFETY PLAN",
        agency: "NYC DOT",
        sentence: "COMPREHENSIVE SAFETY PLAN",
        fetchedAt: 1,
      });
      await ctx.db.insert("cornerWork", {
        slug: "nyc-atlantic-flatbush",
        url: NYC_PAGE,
        title: NYC_TITLE,
        agency: "NYC DOT",
        sentence: NYC_SENTENCE,
        fetchedAt: 2,
      });
    });
    const { rows } = await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" });
    expect(rows.map((r) => r.url)).toEqual([NYC_PAGE]);
  });

  it("says nothing was checked before any refresh", async () => {
    const t = setup();
    expect(await t.query(api.cornerWork.list, { slug: "nyc-atlantic-flatbush" })).toEqual({
      checkedAt: null,
      rows: [],
    });
    expect(await t.query(api.cornerWork.list, { slug: "no-such-corner" })).toEqual({
      checkedAt: null,
      rows: [],
    });
  });
});

describe("the weekly refresh", () => {
  it("runs once a week with a budget under 30 credits", () => {
    expect(CORNER_WORK_CRON_CREDITS).toBeLessThan(30);
    expect(CORNER_WORK_WEEK_CAP).toBeLessThan(30);
    expect(crons.crons["corner work"]).toMatchObject({
      name: "cornerWork:refresh",
      args: [{ budget: CORNER_WORK_CRON_CREDITS }],
      schedule: { type: "weekly" },
    });
  });
});

describe("rows from before the echo rule", () => {
  const ECHO = "COMPREHENSIVE SAFETY PLAN";
  const GOOD =
    "The study proposes shorter crossings where Flatbush Avenue meets Atlantic Avenue in Brooklyn.";

  it("reads again a page whose every stored row only repeats its title, and keeps its new row in place of the old", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("cornerWorkPages", {
        url: NYC_PDF,
        checkedAt: 1,
        kept: ["nyc-atlantic-flatbush"],
        reason: "kept",
      });
      await ctx.db.insert("cornerWork", {
        slug: "nyc-atlantic-flatbush",
        url: NYC_PDF,
        title: ECHO,
        agency: "NYC DOT",
        sentence: ECHO,
        fetchedAt: 1,
      });
    });
    const calls = stubFirecrawl({
      results: { ...RESULTS, nyc: [{ url: NYC_PDF, title: "Atlantic Ave Flatbush Ave study" }] },
      pages: {
        ...PAGES,
        [NYC_PDF]: {
          markdown: `# ${ECHO}\n\n${GOOD}`,
          json: { aboutThisPlace: true, title: ECHO, sentence: GOOD },
        },
      },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).toContain(NYC_PDF);
    const stored = await t.run((ctx) =>
      ctx.db
        .query("cornerWork")
        .withIndex("by_slug", (q) => q.eq("slug", "nyc-atlantic-flatbush"))
        .collect(),
    );
    expect(stored.filter((r) => r.url === NYC_PDF).map((r) => r.sentence)).toEqual([GOOD]);
  });

  it("never reads again a page whose stored row still passes", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("cornerWorkPages", {
        url: NYC_PDF,
        checkedAt: 1,
        kept: ["nyc-atlantic-flatbush"],
        reason: "kept",
      });
      await ctx.db.insert("cornerWork", {
        slug: "nyc-atlantic-flatbush",
        url: NYC_PDF,
        title: ECHO,
        agency: "NYC DOT",
        sentence: GOOD,
        fetchedAt: 1,
      });
    });
    const calls = stubFirecrawl({
      results: { ...RESULTS, nyc: [{ url: NYC_PDF, title: "Atlantic Ave Flatbush Ave study" }] },
    });
    await t.action(internal.cornerWork.refresh, FILL);
    expect(reads(calls)).not.toContain(NYC_PDF);
  });
});

describe("judgePage", () => {
  it("refuses a page whose sentence only repeats its title", () => {
    const search = SEARCHES.find((s) => s.id === "nyc")!;
    const markdown =
      "# COMPREHENSIVE SAFETY PLAN\n\nCOMPREHENSIVE SAFETY PLAN\n\nAtlantic Avenue and Flatbush Avenue.";
    const verdict = judgePage(search, NYC_PDF, NYC_PDF, markdown, "", {
      aboutThisPlace: true,
      title: "COMPREHENSIVE SAFETY PLAN",
      sentence: "COMPREHENSIVE SAFETY PLAN",
    });
    expect(verdict.rows).toEqual([]);
    expect(verdict.reason).toBe("sentence repeats the title or names no street");
  });

  it("shows exactly the words it checked against the page", () => {
    const search = SEARCHES.find((s) => s.id === "frey-agencies")!;
    const url = "https://www.cobbcounty.gov/transportation/frey-road";
    const markdown =
      "# Frey Road Plan\n\nDelays on Frey Road > 30 minutes are expected on weekdays near Chastain Road.";
    const { rows } = judgePage(search, url, url, markdown, "Frey Road Plan | Cobb County", {
      aboutThisPlace: true,
      title: "Frey Road Plan",
      sentence: "Delays on Frey Road\n> 30 minutes are expected on weekdays near Chastain Road.",
    });
    // A row may be refused, but never shown with words the page does not have ("> 30" lost).
    for (const row of rows) expect(markdown).toContain(row.sentence);
    expect(rows.length).toBeGreaterThan(0);
  });
});

// "Who is already working on this corner": public projects, studies and plans for each corner
// from official transport agency pages, found and read by Firecrawl, through its Convex
// component (@firecrawl/firecrawl-convex). A weekly cron runs the refresh; nothing a visitor
// does calls Firecrawl. The corner page reads the stored rows through `list`.
//
// Every row passes the checks in convex/cornerWorkSources.ts. Each paid read is logged in
// cornerWorkPages, so no page is paid for twice, and each refresh in cornerWorkRuns, so a
// rolling week of refreshes stays under CORNER_WORK_WEEK_CAP credits.
import { FirecrawlClient } from "@firecrawl/firecrawl-convex";
import { ConvexError, v } from "convex/values";
import { RATING_WORDS } from "../src/kernel/ratingWords";
import { components, internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, query } from "./_generated/server";
import {
  KNOWN_PAGES,
  PDF_PAGES,
  SEARCH_COST,
  SEARCH_LIMIT,
  SEARCHES,
  agencyFor,
  inPage,
  namesCorner,
  readCost,
  searchHit,
  type CornerSearch,
} from "./cornerWorkSources";
import { paused } from "./limits";

const firecrawl = new FirecrawlClient(components.firecrawl);

/** The weekly cron's budget, in Firecrawl credits. */
export const CORNER_WORK_CRON_CREDITS = 25;
/** Most credits refreshes may spend in any seven days, unless a run is given its own cap. */
export const CORNER_WORK_WEEK_CAP = 29;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Rows a corner shows at most. */
const ROWS_SHOWN = 6;
const SENTENCE_CHARS = { min: 20, max: 300 } as const;
const TITLE_CHARS = 200;

/** What the page reader is asked for. The words it returns are kept only if the page has them. */
const READING = {
  type: "object",
  properties: {
    aboutThisPlace: { type: "boolean" },
    title: { type: "string" },
    sentence: { type: "string" },
  },
  required: ["aboutThisPlace", "title", "sentence"],
} as const;

function readingPrompt(place: string): string {
  return (
    "This is a page from a public agency. Say whether it describes a public project, study or " +
    `plan at, or on a road that runs through, ${place}. aboutThisPlace is true only then. ` +
    "title: the name of that project, study or plan, copied word for word from the page. " +
    "sentence: one sentence copied word for word from the page that says what it does. " +
    "Copy; do not write new words. If the page has no such project, set aboutThisPlace to false " +
    "and leave title and sentence empty."
  );
}

type Outcome = "done" | "budget" | "week cap" | "paused" | "out of credits" | "error";

const rowValidator = v.object({
  title: v.string(),
  agency: v.string(),
  sentence: v.string(),
  url: v.string(),
  fetchedAt: v.number(),
});

/**
 * A corner's rows, and when its search last ran. `checkedAt` is null until a refresh has run
 * every search for the corner; rows are empty when it ran and nothing passed.
 */
export const list = query({
  args: { slug: v.string() },
  returns: v.object({
    checkedAt: v.union(v.number(), v.null()),
    rows: v.array(rowValidator),
  }),
  handler: async (ctx, { slug }) => {
    const runs = await ctx.db
      .query("cornerWorkRuns")
      .withIndex("by_startedAt")
      .order("desc")
      .take(52);
    const checked = runs.find((r) => r.corners.includes(slug));
    const rows = await ctx.db
      .query("cornerWork")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .take(ROWS_SHOWN);
    return {
      checkedAt: checked?.finishedAt ?? null,
      rows: rows
        .map(({ title, agency, sentence, url, fetchedAt }) => ({
          title,
          agency,
          sentence,
          url,
          fetchedAt,
        }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    };
  },
});

/** Credits spent by refreshes that started after `since`. */
export const spentSince = internalQuery({
  args: { since: v.number() },
  returns: v.number(),
  handler: async (ctx, { since }) => {
    const runs = await ctx.db
      .query("cornerWorkRuns")
      .withIndex("by_startedAt", (q) => q.gt("startedAt", since))
      .collect();
    return runs.reduce((sum, r) => sum + r.spent, 0);
  },
});

/** The URLs among these that a refresh has already paid to read. */
export const checkedUrls = internalQuery({
  args: { urls: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, { urls }) => {
    const seen: string[] = [];
    for (const url of urls) {
      const page = await ctx.db
        .query("cornerWorkPages")
        .withIndex("by_url", (q) => q.eq("url", url))
        .first();
      if (page) seen.push(url);
    }
    return seen;
  },
});

/** Logs one read page, and stores its row for each corner it was kept for. */
export const recordPage = internalMutation({
  args: {
    url: v.string(),
    reason: v.string(),
    rows: v.array(
      v.object({
        slug: v.string(),
        title: v.string(),
        agency: v.string(),
        sentence: v.string(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { url, reason, rows }) => {
    const now = Date.now();
    await ctx.db.insert("cornerWorkPages", {
      url,
      checkedAt: now,
      kept: rows.map((r) => r.slug),
      reason,
    });
    for (const row of rows) {
      const existing = await ctx.db
        .query("cornerWork")
        .withIndex("by_slug", (q) => q.eq("slug", row.slug))
        .collect();
      if (existing.some((r) => r.url === url)) continue;
      await ctx.db.insert("cornerWork", { ...row, url, fetchedAt: now });
    }
    return null;
  },
});

export const recordRun = internalMutation({
  args: {
    startedAt: v.number(),
    budget: v.number(),
    spent: v.number(),
    searches: v.number(),
    pagesRead: v.number(),
    kept: v.number(),
    outcome: v.union(
      v.literal("done"),
      v.literal("budget"),
      v.literal("week cap"),
      v.literal("paused"),
      v.literal("out of credits"),
      v.literal("error"),
    ),
    corners: v.array(v.string()),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("cornerWorkRuns", { ...args, finishedAt: Date.now() });
    return null;
  },
});

type Reading = { aboutThisPlace?: unknown; title?: unknown; sentence?: unknown };

/**
 * What a read page gives each of the search's corners: a row, or the reason it gives none.
 * Exported for the tests.
 */
export function judgePage(
  search: CornerSearch,
  url: string,
  markdown: string,
  pageTitle: string,
  reading: Reading | undefined,
): { reason: string; rows: { slug: string; title: string; agency: string; sentence: string }[] } {
  const agency = agencyFor(url);
  if (!agency) return { reason: "not an official agency page", rows: [] };
  if (!reading || reading.aboutThisPlace !== true)
    return { reason: "not about this place", rows: [] };
  const title = typeof reading.title === "string" ? reading.title.trim() : "";
  const sentence = typeof reading.sentence === "string" ? reading.sentence.trim() : "";
  if (
    !title ||
    title.length > TITLE_CHARS ||
    !(inPage(title, markdown) || inPage(title, pageTitle))
  )
    return { reason: "title not on the page", rows: [] };
  if (!inPage(sentence, markdown)) return { reason: "sentence not on the page", rows: [] };
  if (sentence.length < SENTENCE_CHARS.min || sentence.length > SENTENCE_CHARS.max)
    return { reason: "sentence too short or too long", rows: [] };
  if (RATING_WORDS.test(title) || RATING_WORDS.test(sentence))
    return { reason: "rates or ranks", rows: [] };
  const corners = search.corners.filter((slug) => namesCorner(slug, markdown));
  if (!corners.length) return { reason: "does not name the corner's streets", rows: [] };
  return {
    reason: "kept",
    rows: corners.map((slug) => ({ slug, title, agency, sentence })),
  };
}

function firecrawlStatus(error: unknown): number | undefined {
  if (error instanceof ConvexError && error.data && typeof error.data === "object") {
    const status = (error.data as { status?: unknown }).status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

class Stop extends Error {
  constructor(readonly outcome: Outcome) {
    super(outcome);
  }
}

/**
 * Runs every search and reads the new official pages they find, within `budget` credits and
 * within `weekCap` (default CORNER_WORK_WEEK_CAP) for refreshes over any seven days. A search
 * is counted at Firecrawl's rate (2 credits per 10 results) since the component does not
 * return its cost; a read at the cost Firecrawl reports, or its worst case.
 */
export const refresh = internalAction({
  args: { budget: v.number(), weekCap: v.optional(v.number()) },
  returns: v.object({
    outcome: v.string(),
    spent: v.number(),
    searches: v.number(),
    pagesRead: v.number(),
    kept: v.number(),
  }),
  handler: async (ctx, { budget, weekCap }) => {
    const startedAt = Date.now();
    let spent = 0;
    let searches = 0;
    let pagesRead = 0;
    let kept = 0;
    // Searches whose every read finished: their corners count as checked.
    const finished = new Set<string>();
    let outcome: Outcome = "done";
    let error: string | undefined;

    const spentThisWeek = await ctx.runQuery(internal.cornerWork.spentSince, {
      since: startedAt - WEEK_MS,
    });
    const allowed = Math.min(budget, (weekCap ?? CORNER_WORK_WEEK_CAP) - spentThisWeek);

    try {
      if (paused()) throw new Stop("paused");
      if (allowed < SEARCH_COST) throw new Stop("week cap");
      const readThisRun = new Set<string>();
      for (const search of SEARCHES) {
        if (spent + SEARCH_COST > allowed) throw new Stop("budget");
        let results;
        try {
          results = await firecrawl.search(ctx, search.query, {
            limit: SEARCH_LIMIT,
            includeDomains: [...search.domains],
            sources: ["web"],
          });
        } catch (e) {
          throw firecrawlStatus(e) === 402 ? new Stop("out of credits") : e;
        }
        spent += SEARCH_COST;
        searches += 1;

        const found = (results.web ?? [])
          .filter((r) =>
            searchHit(search, r as { url?: string; title?: string; description?: string }),
          )
          .map((r) => String(r.url));
        const known = KNOWN_PAGES.filter((p) => p.search === search.id).map((p) => p.url);
        const candidates = [...new Set([...found, ...known])].filter((u) => !readThisRun.has(u));
        const seen = new Set(
          candidates.length
            ? await ctx.runQuery(internal.cornerWork.checkedUrls, { urls: candidates })
            : [],
        );

        let allRead = true;
        for (const url of candidates) {
          if (seen.has(url)) continue;
          const worst = readCost(url);
          if (spent + worst > allowed) throw new Stop("budget");
          readThisRun.add(url);
          let page;
          try {
            page = await firecrawl.scrape(ctx, url, {
              formats: [
                "markdown",
                { type: "json", schema: { ...READING }, prompt: readingPrompt(search.place) },
              ],
              onlyMainContent: true,
              parsers: [{ type: "pdf", maxPages: PDF_PAGES }],
            });
          } catch (e) {
            if (firecrawlStatus(e) === 402) throw new Stop("out of credits");
            // What a failed read was charged is not known, so it counts at its worst case. The
            // page is not logged, so the next refresh reads it again, and until one does, this
            // search's corners are not "checked".
            spent += worst;
            allRead = false;
            continue;
          }
          const charged = page.metadata?.creditsUsed;
          spent += typeof charged === "number" ? charged : worst;
          pagesRead += 1;
          const verdict = judgePage(
            search,
            url,
            page.markdown ?? "",
            typeof page.metadata?.title === "string" ? page.metadata.title : "",
            page.json as Reading | undefined,
          );
          kept += verdict.rows.length;
          await ctx.runMutation(internal.cornerWork.recordPage, { url, ...verdict });
        }
        if (allRead) finished.add(search.id);
      }
    } catch (e) {
      if (e instanceof Stop) outcome = e.outcome;
      else {
        outcome = "error";
        error = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
      }
    }
    // A corner is checked only when every search for it ran in this refresh.
    const complete = [...new Set(SEARCHES.flatMap((s) => s.corners))].filter((slug) =>
      SEARCHES.filter((s) => s.corners.includes(slug)).every((s) => finished.has(s.id)),
    );
    await ctx.runMutation(internal.cornerWork.recordRun, {
      startedAt,
      budget,
      spent,
      searches,
      pagesRead,
      kept,
      outcome,
      corners: complete,
      ...(error ? { error } : {}),
    });
    return { outcome, spent, searches, pagesRead, kept };
  },
});

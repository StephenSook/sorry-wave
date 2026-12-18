// "Who is already working on this corner": public projects, studies and plans for each corner
// from official transport agency pages, found and read by Firecrawl, through its Convex
// component (@firecrawl/firecrawl-convex). A weekly cron runs the refresh; nothing a visitor
// does calls Firecrawl. The corner page reads the stored rows through `list`.
//
// Every row passes the checks in convex/cornerWorkSources.ts. Each paid read is logged in
// cornerWorkPages, so no page is paid for twice. Each refresh first reserves its credits in
// cornerWorkRuns, in one mutation, so two refreshes can never pass the cap together and a
// refresh that dies midway still counts at its whole reservation.
import { FirecrawlClient } from "@firecrawl/firecrawl-convex";
import { ConvexError, v } from "convex/values";
import { RATING_WORDS } from "../src/kernel/ratingWords";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type QueryCtx,
} from "./_generated/server";
import {
  KNOWN_PAGES,
  PDF_PAGES,
  READ_COST,
  SEARCH_COST,
  SEARCH_LIMIT,
  SEARCHES,
  agencyFor,
  namesCorner,
  sentenceSays,
  quoteText,
  quotedIn,
  searchHit,
  titleOn,
  type CornerSearch,
} from "./cornerWorkSources";
import { paused } from "./limits";

const firecrawl = new FirecrawlClient(components.firecrawl);

/** The weekly cron's budget, in Firecrawl credits. */
export const CORNER_WORK_CRON_CREDITS = 25;
/**
 * Most credits refreshes may spend within CAP_WINDOW_MS, unless a run is given its own cap.
 * The window is six days, so each weekly cron run never counts the last one, while any other
 * run between two crons does.
 */
export const CORNER_WORK_WEEK_CAP = 29;
const DAY_MS = 24 * 60 * 60 * 1000;
const CAP_WINDOW_MS = 6 * DAY_MS;
/** A run with no finish this long after its start has died: an action stops at 10 minutes. */
const RUN_ALIVE_MS = 15 * 60 * 1000;
/** A page whose reads failed this many times is left alone. */
const MAX_FAILURES = 2;
/** Rows a corner shows at most, newest first. */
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
    "sentence: one whole sentence copied word for word from the page that says what it does " +
    "there, naming the place or the project. The sentence is never the title again. " +
    "Copy; do not write new words. If the page has no such project, set aboutThisPlace to false " +
    "and leave title and sentence empty."
  );
}

const outcomes = [
  "running",
  "done",
  "busy",
  "budget",
  "week cap",
  "paused",
  "out of credits",
  "error",
] as const;
type Outcome = (typeof outcomes)[number];
const outcomeValidator = v.union(...outcomes.map((o) => v.literal(o)));

const rowValidator = v.object({
  title: v.string(),
  agency: v.string(),
  sentence: v.string(),
  url: v.string(),
  fetchedAt: v.number(),
});

/**
 * A corner's rows, newest six, and when its search last ran. `checkedAt` is null until a
 * finished refresh has run every search for the corner; rows are empty when it ran and nothing
 * passed.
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
    const checked = runs.find((r) => r.finishedAt !== undefined && r.corners.includes(slug));
    const rows = await ctx.db
      .query("cornerWork")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .order("desc")
      .take(ROWS_SHOWN);
    return {
      checkedAt: checked?.finishedAt ?? null,
      // A row kept before a rule existed shows only if it passes that rule too.
      rows: rows
        .filter((r) => sentenceSays(slug, r.title, r.sentence))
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

/** A credit amount from a caller: anything not a finite number at or above zero counts as 0. */
function credits(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Opens a refresh: refuses it, or reserves the credits it may spend. One mutation, so two
 * refreshes started together see each other. A run still open counts at the larger of its
 * reservation and what it has reported, since what it spent may not be known.
 */
export const startRun = internalMutation({
  args: { budget: v.number(), weekCap: v.optional(v.number()) },
  returns: v.object({
    runId: v.id("cornerWorkRuns"),
    allowed: v.number(),
    refused: v.union(outcomeValidator, v.null()),
  }),
  handler: async (ctx, { budget, weekCap }) => {
    const now = Date.now();
    const recent = await ctx.db
      .query("cornerWorkRuns")
      .withIndex("by_startedAt", (q) => q.gt("startedAt", now - CAP_WINDOW_MS))
      .collect();
    const used = recent.reduce(
      (sum, r) => sum + (r.finishedAt === undefined ? Math.max(r.spent, r.reserved) : r.spent),
      0,
    );
    const busy = recent.some((r) => r.finishedAt === undefined && now - r.startedAt < RUN_ALIVE_MS);
    const asked = credits(budget);
    const room = credits(weekCap ?? CORNER_WORK_WEEK_CAP) - used;
    const allowed = Math.max(0, Math.min(asked, room));
    const refused: Outcome | null = paused()
      ? "paused"
      : busy
        ? "busy"
        : allowed < SEARCH_COST
          ? asked <= room
            ? "budget"
            : "week cap"
          : null;
    const runId = await ctx.db.insert("cornerWorkRuns", {
      startedAt: now,
      ...(refused ? { finishedAt: now } : {}),
      budget: asked,
      reserved: refused ? 0 : allowed,
      spent: 0,
      searches: 0,
      pagesRead: 0,
      kept: 0,
      outcome: refused ?? "running",
      corners: [],
    });
    return { runId, allowed: refused ? 0 : allowed, refused };
  },
});

/** Closes a refresh with what it spent and how it ended. */
export const finishRun = internalMutation({
  args: {
    runId: v.id("cornerWorkRuns"),
    spent: v.number(),
    searches: v.number(),
    pagesRead: v.number(),
    kept: v.number(),
    outcome: outcomeValidator,
    corners: v.array(v.string()),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { runId, ...done }) => {
    await ctx.db.patch(runId, { ...done, finishedAt: Date.now() });
    return null;
  },
});

/** True when one of the rows this page kept still passes the rules for showing it. */
async function keepsAShownRow(
  ctx: QueryCtx,
  url: string,
  slugs: readonly string[],
): Promise<boolean> {
  for (const slug of slugs) {
    const rows = await ctx.db
      .query("cornerWork")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .collect();
    if (rows.some((r) => r.url === url && sentenceSays(slug, r.title, r.sentence))) return true;
  }
  return false;
}

/**
 * The URLs among these that are not read again: `judged` once, or `retired` after failing too
 * often. A retired page was never judged, so its search does not count as done.
 */
export const checkedUrls = internalQuery({
  args: { urls: v.array(v.string()) },
  returns: v.object({ judged: v.array(v.string()), retired: v.array(v.string()) }),
  handler: async (ctx, { urls }) => {
    const judged: string[] = [];
    const retired: string[] = [];
    for (const url of urls) {
      const page = await ctx.db
        .query("cornerWorkPages")
        .withIndex("by_url", (q) => q.eq("url", url))
        .first();
      if (!page) continue;
      if (page.failures === undefined) {
        // A page whose every stored row fails a rule added since is read again, once more.
        if (page.kept.length && !(await keepsAShownRow(ctx, url, page.kept))) continue;
        judged.push(url);
      } else if (page.failures >= MAX_FAILURES) retired.push(url);
    }
    return { judged, retired };
  },
});

const pageRowValidator = v.object({
  slug: v.string(),
  title: v.string(),
  agency: v.string(),
  sentence: v.string(),
});

/**
 * Logs one paid read. A judged page stores its rows; a failed read only counts the failure, so
 * the page is read again until it fails MAX_FAILURES times.
 */
export const recordPage = internalMutation({
  args: {
    url: v.string(),
    reason: v.string(),
    failed: v.boolean(),
    rows: v.array(pageRowValidator),
  },
  returns: v.null(),
  handler: async (ctx, { url, reason, failed, rows }) => {
    const now = Date.now();
    const page = await ctx.db
      .query("cornerWorkPages")
      .withIndex("by_url", (q) => q.eq("url", url))
      .first();
    const base = { url, checkedAt: now, kept: failed ? [] : rows.map((r) => r.slug), reason };
    const failures = failed ? (page?.failures ?? 0) + 1 : undefined;
    if (page) await ctx.db.patch(page._id, { ...base, failures });
    else await ctx.db.insert("cornerWorkPages", failures ? { ...base, failures } : base);
    // A judged read replaces what an earlier read of the same page kept.
    if (!failed && page) {
      for (const slug of new Set([...page.kept, ...rows.map((r) => r.slug)])) {
        const old = await ctx.db
          .query("cornerWork")
          .withIndex("by_slug", (q) => q.eq("slug", slug))
          .collect();
        for (const r of old) if (r.url === url) await ctx.db.delete(r._id);
      }
    }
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

type Reading = { aboutThisPlace?: unknown; title?: unknown; sentence?: unknown };

/**
 * What a read page gives each of the search's corners: a row, or the reason it gives none.
 * `finalUrl` is where the read ended up; it must belong to the same agency as `url`.
 */
export function judgePage(
  search: CornerSearch,
  url: string,
  finalUrl: string,
  markdown: string,
  pageTitle: string,
  reading: Reading | undefined,
): { reason: string; rows: { slug: string; title: string; agency: string; sentence: string }[] } {
  const agency = agencyFor(url);
  if (!agency) return { reason: "not an official agency page", rows: [] };
  if (agencyFor(finalUrl) !== agency) return { reason: "left the agency site", rows: [] };
  if (!reading || reading.aboutThisPlace !== true)
    return { reason: "not about this place", rows: [] };
  const rawTitle = typeof reading.title === "string" ? reading.title : "";
  const rawSentence = typeof reading.sentence === "string" ? reading.sentence : "";
  // A row shows exactly the text that was checked against the page.
  const title = quoteText(rawTitle);
  const sentence = quoteText(rawSentence);
  if (!title || title.length > TITLE_CHARS || !titleOn(rawTitle, markdown, pageTitle))
    return { reason: "title not on the page", rows: [] };
  if (!quotedIn(rawSentence, markdown)) return { reason: "sentence not on the page", rows: [] };
  if (sentence.length < SENTENCE_CHARS.min || sentence.length > SENTENCE_CHARS.max)
    return { reason: "sentence too short or too long", rows: [] };
  if (RATING_WORDS.test(title) || RATING_WORDS.test(sentence))
    return { reason: "rates or ranks", rows: [] };
  const named = search.corners.filter((slug) => namesCorner(slug, markdown));
  if (!named.length) return { reason: "does not name the corner's streets", rows: [] };
  const corners = named.filter((slug) => sentenceSays(slug, title, sentence));
  if (!corners.length) return { reason: "sentence repeats the title or names no street", rows: [] };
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

type RefreshResult = {
  outcome: string;
  spent: number;
  searches: number;
  pagesRead: number;
  kept: number;
};

class Stop extends Error {
  constructor(readonly outcome: Outcome) {
    super(outcome);
  }
}

/**
 * Runs every search and reads the new official pages they find, within the credits startRun
 * reserves: at most `budget`, and at most `weekCap` (default CORNER_WORK_WEEK_CAP) across the
 * runs of the last six days. Every search and read is counted at its worst case before it is
 * sent, since its cost is known only once it answers; a read Firecrawl reports is then counted
 * at what it reports. The component retries a failed call up to three times (408, 425, 429 and
 * 5xx). Firecrawl's billing page says a scrape that returns no document costs 0 credits
 * (docs.firecrawl.dev/billing, read 2026-12-18), so retried reads cost only their answered
 * attempt. It does not say what a failed search costs: NOT VERIFIED, so each run's spend is
 * checked against Firecrawl's own credit usage (hackathon.md).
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
  handler: async (ctx, { budget, weekCap }): Promise<RefreshResult> => {
    const start: { runId: Id<"cornerWorkRuns">; allowed: number; refused: Outcome | null } =
      await ctx.runMutation(internal.cornerWork.startRun, { budget, weekCap });
    if (start.refused)
      return { outcome: start.refused, spent: 0, searches: 0, pagesRead: 0, kept: 0 };
    const runId: Id<"cornerWorkRuns"> = start.runId;
    const allowed = start.allowed;
    let spent = 0;
    let searches = 0;
    let pagesRead = 0;
    let kept = 0;
    // Searches whose every read finished: their corners count as checked.
    const finished = new Set<string>();
    let outcome: Outcome = "done";
    let error: string | undefined;

    try {
      const readThisRun = new Set<string>();
      for (const search of SEARCHES) {
        if (spent + SEARCH_COST > allowed) throw new Stop("budget");
        spent += SEARCH_COST;
        searches += 1;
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

        const found = (results.web ?? [])
          .filter((r) =>
            searchHit(search, r as { url?: string; title?: string; description?: string }),
          )
          .map((r) => String(r.url));
        const known = KNOWN_PAGES.filter((p) => p.search === search.id).map((p) => p.url);
        const candidates = [...new Set([...found, ...known])].filter((u) => !readThisRun.has(u));
        const { judged, retired } = candidates.length
          ? await ctx.runQuery(internal.cornerWork.checkedUrls, { urls: candidates })
          : { judged: [], retired: [] };
        const seen = new Set(judged);
        const given = new Set(retired);

        let allRead = true;
        for (const url of candidates) {
          if (seen.has(url)) continue;
          // Not read is not "nothing found", so the corner is not called checked.
          if (given.has(url)) {
            allRead = false;
            continue;
          }
          if (spent + READ_COST > allowed) throw new Stop("budget");
          readThisRun.add(url);
          spent += READ_COST;
          let page;
          try {
            page = await firecrawl.scrape(ctx, url, {
              formats: [
                "markdown",
                { type: "json", schema: { ...READING }, prompt: readingPrompt(search.place) },
              ],
              onlyMainContent: true,
              proxy: "basic",
              parsers: [{ type: "pdf", maxPages: PDF_PAGES }],
            });
          } catch (e) {
            if (firecrawlStatus(e) === 402) throw new Stop("out of credits");
            allRead = false;
            await ctx.runMutation(internal.cornerWork.recordPage, {
              url,
              reason: "read failed",
              failed: true,
              rows: [],
            });
            continue;
          }
          const charged = page.metadata?.creditsUsed;
          if (typeof charged === "number" && charged >= 0) spent += charged - READ_COST;
          pagesRead += 1;
          const status = page.metadata?.statusCode;
          if (typeof status === "number" && status >= 400) {
            // The agency's site failed to serve it: unread, not judged.
            allRead = false;
            await ctx.runMutation(internal.cornerWork.recordPage, {
              url,
              reason: `the site answered ${status}`,
              failed: true,
              rows: [],
            });
            continue;
          }
          const verdict = judgePage(
            search,
            url,
            typeof page.metadata?.url === "string" ? page.metadata.url : url,
            page.markdown ?? "",
            typeof page.metadata?.title === "string" ? page.metadata.title : "",
            page.json as Reading | undefined,
          );
          kept += verdict.rows.length;
          await ctx.runMutation(internal.cornerWork.recordPage, {
            url,
            failed: false,
            ...verdict,
          });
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
    // A corner is checked only when every search for it ran, with every read, in this refresh.
    const corners = [...new Set(SEARCHES.flatMap((s) => s.corners))].filter((slug) =>
      SEARCHES.filter((s) => s.corners.includes(slug)).every((s) => finished.has(s.id)),
    );
    await ctx.runMutation(internal.cornerWork.finishRun, {
      runId,
      spent,
      searches,
      pagesRead,
      kept,
      outcome,
      corners,
      ...(error ? { error } : {}),
    });
    return { outcome, spent, searches, pagesRead, kept };
  },
});

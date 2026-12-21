// Check visible copy, including values computed or supplied by ProofPage's children.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const words =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const number = new RegExp(
  String.raw`(?<![\w])(?:[-+]?\d{1,3}(?:,\d{3})+|[-+]?\d+)(?:\.\d+)?%?|\b(?:${words.join("|")})\b`,
  "gi",
);

// Replace with spaces, preserving line numbers and keeping adjacent claims separate.
const rules = [
  [
    "code",
    "Markdown code spans and fenced command examples are literal syntax",
    /^ {0,3}`{3}[^\n]*\n[\s\S]*?^ {0,3}`{3} *$|`[^`\n]+`/gm,
  ],
  ["port", "local host and port pairs address services", /\b(?:localhost|127\.0\.0\.1):\d{1,5}\b/g],
  [
    "link",
    "URL and link destinations are addresses, visible labels still count",
    /https?:\/\/[^\s)<>]+|(?<=\]\()[^\s)]*(?=\))/g,
  ],
  [
    "commit",
    "a log entry's heading ends in a short commit SHA; read before the date goes",
    /(?<=^### \d{4}-\d{2}-\d{2} - )[0-9a-f]{7}$/gm,
  ],
  [
    "date",
    "ISO calendar dates and timestamps date the log or snapshot",
    /\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T\d{2}:\d{2}:\d{2}Z)?\b/g,
  ],
  [
    "version",
    "named software releases and v-prefixed versions identify software",
    /\b(?:(?:Node\.js|React|Tailwind CSS|Playwright(?: version)?) +\(?v?|v)\d+(?:\.\d+)*\b/g,
  ],
  [
    "model",
    "a model id such as gemini-2.5-flash-lite names a model, not a measurement",
    /\b(?:gemini|gpt|claude)-[\w.-]+/g,
  ],
  ["ordinal", "a Markdown ordered list marker locates a step", /^ {0,3}\d+[.)](?=\s)/gm],
  [
    "snapshot",
    "labelled SHA-256 digests and the crash sources' dataset identifiers",
    /\b(?:sha256\s+[a-f0-9]{64}|85ca-t3if|68nd-jvt3|bm4k-52h4|h9gi-nx95)\b/g,
  ],
  [
    "identifier",
    "known deployment names, file formats and milestone labels are identifiers",
    /\b(?:moonlit-salmon-276|whimsical-owl-605|sha256|woff2|M[01]|e2e)\b/g,
  ],
  [
    "pronoun",
    "these uses of one refer back to a noun",
    /\b(?:existing one and its records|one\u2019s own risk|this one\.)/g,
  ],
];

export function scan(file, text, facts) {
  const errors = [];
  const warnings = [];
  const known = new Set();
  const percentages = new Set();
  for (const fact of facts) {
    if (fact.tag === "NOT VERIFIED" || typeof fact.value !== "number") continue;
    const values = fact.name.endsWith(" (%)") ? percentages : known;
    values.add(fact.value);
  }
  let count = 0;
  const blank = (s) => s.replace(/[^\n]/g, " ");
  for (const [name, , rule] of rules) {
    if (!file.endsWith(".md") && (name === "ordinal" || name === "code")) continue;
    text = text.replace(rule, blank);
  }

  // Historical exceptions only match their original words on their own surface.
  // Never put an unsupported number into the general pool of accepted values.
  for (const fact of facts) {
    if (fact.tag !== "NOT VERIFIED" || fact.source !== file) continue;
    const start = text.indexOf(fact.value);
    if (
      start < 0 ||
      /[\w.,]/.test(text[start - 1] ?? "") ||
      /\w/.test(text[start + fact.value.length] ?? "")
    )
      continue;
    count += [...fact.value.matchAll(number)].length;
    warnings.push(
      `${file}:${text.slice(0, start).split("\n").length} NOT VERIFIED: ${fact.value} (${fact.name})`,
    );
    text = text.replace(fact.value, blank);
  }
  // hackathon.md is checked in full. In docs/BUILD-LOG.md, the full log behind it, the sections
  // above "## Log" are checked like any surface. The dated entries below it are a record of past
  // runs, each checked by its own guard when it was written, so their numbers are counted and
  // printed, not matched. Without the heading, the whole file is checked.
  let logCount = 0;
  if (file === "docs/BUILD-LOG.md") {
    const at = text.search(/^## Log$/m);
    if (at >= 0) {
      const log = text.slice(at);
      logCount = [...log.matchAll(number)].length;
      text = text.slice(0, at) + blank(log);
    }
  }
  text.split("\n").forEach((line, i) => {
    for (const [token] of line.matchAll(number)) {
      count++;
      const word = words.indexOf(token.toLowerCase());
      const values = token.endsWith("%") ? percentages : known;
      const value = word < 0 ? Number(token.replaceAll(",", "").replace(/%$/, "")) : word;
      if (!values.has(value))
        errors.push(`${file}:${i + 1}: ${token} missing from docs/facts.json`);
    }
  });
  return { count, errors, warnings, logCount };
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const DAY = String.raw`\d{4}-\d{2}-\d{2}|(?:${MONTHS.join("|")}) \d{1,2}, \d{4}`;
// "as of 2026-12-16" in the docs and on /proof, "as of Dec 16, 2026" on a corner page.
const AS_OF = new RegExp(String.raw`\b[Aa]s of (${DAY})\b`, "g");
// What stands before an "as of" that opens a clause: nothing but marks, or a comma, semicolon or
// colon, or a joining word.
const OPENS_CLAUSE = /^[^\p{L}\d]*$|[,;:]\s*$|\b(?:and|but|while)\s+$/iu;
// A sentence ends at its last mark: a closing quote, bracket or bold mark can follow the stop.
const SENTENCE_END = /(?<=[.!?][^\p{L}\d\s]*)\s+/u;
// Any written day: its digits are never a count.
const DAY_SPAN = new RegExp(String.raw`\b(?:${DAY})\b`, "g");
// The next one to three words, none a number, end on a crash word. "One for each crash" or
// "one per record" is a rate, not a count, so "each", "every" and "per" end the match.
const CRASH_WORD =
  /^\s*(?:(?!(?:each|every|per)\b)[^\s\d]+\s+){0,2}(?:crash|crashes|record|records)\b/i;

/**
 * Whether the text between a count and a day opens a bracket around the day and another number:
 * "384 crashes (with 228 takes as of 2026-12-16)" dates the takes. A distance is not a number
 * with its own day: "384 crashes (within 40 m as of 2026-12-16)" dates the crashes.
 */
function datesAnother(between) {
  const inside = between.match(/\([^()]*$/)?.[0] ?? "";
  return [...inside.matchAll(number)].some(
    (m) => !/^\s*m\b/.test(inside.slice(m.index + m[0].length)),
  );
}

function isoDay(text) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const [mon, day, year] = text.replace(",", "").split(" ");
  return `${year}-${String(MONTHS.indexOf(mon) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/**
 * A crash count must say the day it was on file. A count is a number followed within three
 * words by "crash", "crashes", "record" or "records" with no other number between, or a number
 * whose value only crash-count facts hold; a number inside a written day is never one. Its day
 * is the first "as of <day>" after it and before the sentence's next count, unless the day stands
 * in brackets with a number of its own. A day that opens a clause ("As of 2026-12-16, 384
 * crashes", ", and as of 2026-12-16 ...") dates the next count after it instead, and only that
 * one. That day must be its fact's asOf. A live page shows the latest check, so with `live` any
 * day from asOf on passes.
 */
export function undatedCounts(file, text, facts, { live = false } = {}) {
  const dated = new Map();
  const others = new Set();
  for (const fact of facts) {
    if (typeof fact.value !== "number") continue;
    if (fact.asOf) dated.set(fact.value, fact.asOf);
    else others.add(fact.value);
  }
  const blank = (s) => s.replace(/[^\n]/g, " ");
  for (const [name, , rule] of rules) {
    if (name === "date") continue;
    if (!file.endsWith(".md") && (name === "ordinal" || name === "code")) continue;
    text = text.replace(rule, blank);
  }
  if (file === "docs/BUILD-LOG.md") {
    const at = text.search(/^## Log$/m);
    if (at >= 0) text = text.slice(0, at) + blank(text.slice(at));
  }
  const errors = [];
  let counts = 0;
  text.split("\n").forEach((line, i) => {
    for (const sentence of line.split(SENTENCE_END)) {
      const asOfs = [...sentence.matchAll(AS_OF)].map((m) => ({
        at: m.index,
        day: isoDay(m[1]),
        opens: OPENS_CLAUSE.test(sentence.slice(0, m.index)),
      }));
      const spans = [...sentence.matchAll(DAY_SPAN)].map((m) => [m.index, m.index + m[0].length]);
      const found = [];
      for (const match of sentence.matchAll(number)) {
        const token = match[0];
        if (token.endsWith("%")) continue;
        if (spans.some(([from, to]) => match.index >= from && match.index < to)) continue;
        const word = words.indexOf(token.toLowerCase());
        const value = word < 0 ? Number(token.replaceAll(",", "")) : word;
        const rest = sentence.slice(match.index + token.length);
        const unique = dated.has(value) && !others.has(value);
        if (!unique && !CRASH_WORD.test(rest)) continue;
        found.push({ token, value, at: match.index });
      }
      found.forEach(({ token, value, at: index }, k) => {
        counts++;
        const end = k + 1 < found.length ? found[k + 1].at : Infinity;
        const start = k > 0 ? found[k - 1].at : -1;
        const own =
          asOfs.find(
            (d) =>
              !d.opens &&
              d.at > index &&
              d.at < end &&
              !datesAnother(sentence.slice(index + token.length, d.at)),
          ) ?? asOfs.findLast((d) => d.opens && d.at > start && d.at < index);
        const asOf = dated.get(value);
        const at = `${file}:${i + 1}: ${token}`;
        if (asOf === undefined)
          errors.push(`${at} is a crash count with no asOf in docs/facts.json`);
        else if (own === undefined) errors.push(`${at} crash count does not say "as of ${asOf}"`);
        else if (!(live ? own.day >= asOf : own.day === asOf))
          errors.push(`${at} crash count is dated ${own.day}, not ${asOf}`);
      });
    }
  });
  return { counts, errors };
}

async function proofText() {
  const { runnerImport } = await import("vite");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { JSDOM } = await import("jsdom");
  const {
    module: { ProofPage },
  } = await runnerImport("./src/routes/pages/ProofPage.tsx", { configFile: false, envDir: false });
  // Exercise the populated view offline, including corners whose rows are private.
  const load = async (file) =>
    (await runnerImport(file, { configFile: false, envDir: false })).module;
  const { manifests, whatIsReal } = await load("./data/proof.ts");
  const { KERNEL_SHA256 } = await load("./src/kernel/artifact.ts");
  const {
    CORNER_CATALOG,
    attributionFor,
    REFRESHED_SOURCES: REFRESHED,
  } = await load("./convex/seed.ts");
  const corners = Object.entries(manifests).map(([slug, m]) => {
    const { city, source } = JSON.parse(readFileSync(`data/corners/${slug}.json`, "utf8"));
    return {
      slug,
      city,
      title: CORNER_CATALOG[slug].title,
      recordsTotal: m.row_count,
      radiusM: m.radius_m,
      windowStart: m.window_start,
      windowEnd: m.window_end,
      snapshotSha256: m.sha256,
      retrievedAt: m.retrieved_at,
      // Offline there is no daily check, so every count is dated by its bake.
      refreshed: REFRESHED.has(source),
      checkedAt: null,
      changedAt: null,
      failureReason: null,
      attribution: attributionFor(source, m.retrieved_at),
    };
  });
  const door = corners.find((c) => CORNER_CATALOG[c.slug].judgeDoor);
  const summary = {
    corners,
    kernelHash: KERNEL_SHA256,
    kernelParity: { slug: door.slug, matches: true },
    whatIsReal: whatIsReal(corners.length, true),
  };
  const fragment = JSDOM.fragment(renderToStaticMarkup(createElement(ProofPage, { summary })));
  const rendered = fragment.querySelectorAll('[data-testid^="proof-"]').length;
  console.log(`check-facts: rendered ${rendered} snapshot counts on /proof`);
  if (!rendered || rendered !== Object.keys(CORNER_CATALOG).length)
    throw Error("Missing proof counts");
  for (const el of fragment.querySelectorAll("script,style,template")) el.remove();
  for (const el of fragment.querySelectorAll("p,div,li,br,h1,h2,h3,td,th,dt,dd")) el.after("\n");
  return fragment.textContent;
}

/**
 * The crash report (public/stats/report.html) counts the snapshots only, so one line at its top
 * dates every count in it, by the facts' one day.
 */
export function undatedReport(html, facts) {
  const days = [...new Set(facts.flatMap((f) => f.asOf ?? []))];
  const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  const said = text.match(/Every count in this report is on file as of (\S+), the day/)?.[1];
  return days.length === 1 && said === days[0]
    ? []
    : [`public/stats/report.html is dated ${said ?? "by no line"}, not ${days.join(" or ")}`];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (file) => readFileSync(file, "utf8");
  const facts = JSON.parse(read("docs/facts.json"));
  const captions = JSON.parse(read("docs/images/writeup/captions.json"));
  const surfaces = [
    ["README.md", read("README.md")],
    ["hackathon.md", read("hackathon.md")],
    ["docs/BUILD-LOG.md", read("docs/BUILD-LOG.md")],
    ["src/routes/pages/ProofPage.tsx (/proof)", await proofText()],
    ["docs/images/writeup/captions.json", Object.values(captions).join("\n")],
  ];
  for (const [name, reason] of rules) console.log(`allow ${name}: ${reason}`);
  let total = 0;
  let datedTotal = 0;
  for (const [file, text] of surfaces) {
    if (!text.trim()) throw Error(`Empty surface: ${file}`);
    const { count, errors, warnings, logCount } = scan(file, text, facts);
    console.log(`${file}: ${count} numbers`);
    if (logCount) {
      console.log(`${file}: ${logCount} numbers in the dated log, counted, not matched`);
    }
    total += count;
    for (const warning of warnings) console.warn(warning);
    for (const error of errors) console.error(error);
    if (errors.length) process.exitCode = 1;
    const dated = undatedCounts(file, text, facts);
    console.log(`${file}: ${dated.counts} crash counts, each needs its "as of" day`);
    datedTotal += dated.counts;
    for (const error of dated.errors) console.error(error);
    if (dated.errors.length) process.exitCode = 1;
  }
  for (const error of undatedReport(read("public/stats/report.html"), facts)) {
    console.error(error);
    process.exitCode = 1;
  }
  console.log(`check-facts: read ${total} numbers on ${surfaces.length} surfaces after exemptions`);
  if (!total) throw Error("No numbers scanned");
  // Every surface names crash counts, so none read means the rule read nothing.
  if (datedTotal < surfaces.length) throw Error(`Only ${datedTotal} crash counts read`);
}

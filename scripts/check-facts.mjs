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
  // hackathon.md: the sections above "## Log" are the summary a judge reads first and are
  // checked like any surface. The dated entries below it are a record of past runs, each
  // checked by its own guard when it was written, so their numbers are counted and printed,
  // not matched. Without the heading, the whole file is checked.
  let logCount = 0;
  if (file === "hackathon.md") {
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
  const { CORNER_CATALOG, attributionFor } = await load("./convex/seed.ts");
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (file) => readFileSync(file, "utf8");
  const facts = JSON.parse(read("docs/facts.json"));
  const surfaces = [
    ["README.md", read("README.md")],
    ["hackathon.md", read("hackathon.md")],
    ["src/routes/pages/ProofPage.tsx (/proof)", await proofText()],
  ];
  for (const [name, reason] of rules) console.log(`allow ${name}: ${reason}`);
  let total = 0;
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
  }
  console.log(`check-facts: read ${total} numbers on ${surfaces.length} surfaces after exemptions`);
  if (!total) throw Error("No numbers scanned");
}

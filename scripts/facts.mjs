// npm run facts [-- --check]. All inputs are local, including the speech parser.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format } from "prettier";
import ts from "typescript";
import { runnerImport } from "vite";
import { isShipped, trackedFiles } from "./check-claims.mjs";

const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const load = async (file) =>
  (await runnerImport(file, { configFile: false, envDir: false })).module;
const measured = (name, value, source) => ({ name, value, tag: "MEASURED", source });
const sourced = (name, value, source) => ({ name, value, tag: "SOURCED", source });

export function countWithin(rows, radius) {
  return rows.filter(({ x, y }) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error("Invalid crash coordinates");
    return Math.hypot(x, y) <= radius;
  }).length;
}

function cornerFacts(slug) {
  const corner = json(`data/corners/${slug}.json`);
  const dir = `data/snapshots/${slug}`;
  const file = `${dir}/manifest.json`;
  const m = json(file);
  if (
    corner.slug !== slug ||
    corner.radius_m !== m.radius_m ||
    !(m.radius_m > 0) ||
    !Number.isInteger(m.row_count) ||
    m.row_count < 0 ||
    typeof m.records_in_repo !== "boolean" ||
    !(Date.parse(m.window_start) <= Date.parse(m.window_end))
  ) {
    throw Error(`Invalid or mismatched manifest: ${file}`);
  }
  const name = `${slug} crash records`;
  const records = `${dir}/records.json`;
  const count = m.records_in_repo
    ? measured(
        name,
        countWithin(json(records), m.radius_m),
        `${records} rows with hypot(x, y) <= ${file} radius_m`,
      )
    : sourced(name, m.row_count, `${file} row_count (private rows)`);
  if (count.value !== m.row_count)
    throw Error(`${records}: in-radius count differs from ${file} row_count`);
  // The day the count was on file: the bake's retrieval day, in UTC. scripts/check-facts.mjs
  // fails any public count that does not say "as of" this day.
  const asOf = /^\d{4}-\d{2}-\d{2}T/.test(m.retrieved_at ?? "")
    ? m.retrieved_at.slice(0, 10)
    : null;
  if (!asOf) throw Error(`${file}: no retrieved_at to date its count`);
  return [
    { ...count, asOf },
    sourced(`${slug} radius (m)`, m.radius_m, `${file} radius_m`),
    sourced(`${slug} first date`, m.window_start, `${file} window_start`),
    sourced(`${slug} last date`, m.window_end, `${file} window_end`),
  ];
}

export async function speechResults(rows) {
  const { parseFinal } = await load("./convex/parse/grammar.ts");
  const { CORNER_LEXICONS } = await load("./convex/parse/corners.ts");
  const correct = rows.filter(({ heard, corner, expect, voice }) => {
    if (!voice || !heard || !expect || !CORNER_LEXICONS[corner])
      throw Error("Invalid speech fixture");
    const parsed = parseFinal(heard, CORNER_LEXICONS[corner]);
    return parsed.kind === "movement" && parsed.movement === expect;
  }).length;
  return { takes: rows.length, voices: new Set(rows.map((row) => row.voice)).size, correct };
}

async function speechFacts() {
  const dir = "fixtures/speech";
  const rows = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap((file) => {
      const fixture = json(`${dir}/${file}`);
      if (!fixture.about.startsWith("Generated speech, not human.") || !fixture.rows.length) {
        throw Error(`Missing generated speech label or takes: ${file}`);
      }
      return fixture.rows;
    });
  if (!rows.length) throw Error("No speech fixtures");
  const { takes, voices, correct } = await speechResults(rows);
  const label = "Generated speech, not human recordings";
  const source = `${dir}/*.json rows`;
  return [
    measured(`${label}: takes`, takes, `${source} count`),
    measured(`${label}: voices`, voices, `${source} distinct voice`),
    measured(
      `${label}: right movement`,
      correct,
      `${source} where convex/parse/grammar.ts parseFinal(heard, CORNER_LEXICONS[corner]).movement equals expect`,
    ),
    measured(
      `${label}: noisy takes`,
      rows.filter((r) => r.noise).length,
      `${source} where noise is true`,
    ),
  ];
}

function textFacts() {
  const file = "data/evals/setB/result.json";
  const result = json(file);
  const label = "Set B";
  return [
    sourced(`${label} labels`, result.labelStatus, `${file} labelStatus`),
    sourced(`${label} sample size`, result.sampleSize, `${file} sampleSize`),
    sourced(
      `${label} labels both passes agreed on`,
      json("data/evals/setB/manifest.json").passes.agreement.kind,
      "data/evals/setB/manifest.json passes.agreement.kind",
    ),
    sourced(
      `${label} labels settled by a third read`,
      json("data/evals/setB/manifest.json").passes.adjudicated,
      "data/evals/setB/manifest.json passes.adjudicated",
    ),
    sourced(`${label} comments with a movement`, result.n, `${file} n`),
    sourced(`${label} drawn right (approach street and movement)`, result.right, `${file} right`),
    sourced(`${label} refusals`, result.refusals, `${file} refusals`),
    sourced(`${label} wrong answers`, result.wrong, `${file} wrong`),
    sourced(`${label} Wilson confidence (%)`, result.confidence, `${file} confidence`),
    measured(
      `${label} lower bound (%)`,
      Number((100 * result.lo).toFixed(1)),
      `${file} lo as a percent`,
    ),
    measured(
      `${label} upper bound (%)`,
      Number((100 * result.hi).toFixed(1)),
      `${file} hi as a percent`,
    ),
    sourced(`${label} comments with no movement`, result.noneN, `${file} noneN`),
    sourced(
      `${label} arrows drawn on comments with no movement`,
      result.falseDraws,
      `${file} falseDraws`,
    ),
    measured(
      `${label} false draw lower bound (%)`,
      Number((100 * result.falseLo).toFixed(1)),
      `${file} falseLo as a percent`,
    ),
    measured(
      `${label} false draw upper bound (%)`,
      Number((100 * result.falseHi).toFixed(1)),
      `${file} falseHi as a percent`,
    ),
    sourced(`${label} sha256`, result.sha256, `${file} sha256`),
    ...beforeTuning(
      `${label} before the grammar was tuned on it`,
      "data/evals/setB/before-tuning.json",
    ),
  ];
}

/** A set's score with the grammar from before the tuning: right, refused, wrong, false draws. */
function beforeTuning(label, file, at = "") {
  const r = at ? json(file)[at] : json(file);
  const field = (name) => `${file} ${at ? `${at}.` : ""}${name}`;
  return [
    sourced(`${label}: drawn right`, r.right, field("right")),
    sourced(`${label}: refusals`, r.refusals, field("refusals")),
    sourced(`${label}: wrong answers`, r.wrong, field("wrong")),
    sourced(
      `${label}: arrows drawn on comments with no movement`,
      r.falseDraws,
      field("falseDraws"),
    ),
  ];
}

/** Held-out set B2, scored once before the tuning and once after it. */
function heldOutFacts() {
  const file = "data/evals/setB2/result.json";
  const manifest = "data/evals/setB2/manifest.json";
  const r = json(file);
  const label = "Set B2 (held out)";
  const { agreement } = json(manifest).passes;
  const split = agreement.of - agreement.kind;
  return [
    sourced(`${label} labels`, r.labelStatus, `${file} labelStatus`),
    sourced(`${label} sample size`, r.sampleSize, `${file} sampleSize`),
    sourced(
      `${label} labels both passes agreed on`,
      json(manifest).passes.agreement.kind,
      `${manifest} passes.agreement.kind`,
    ),
    sourced(
      `${label} labels settled by a third read`,
      json(manifest).passes.adjudicated,
      `${manifest} passes.adjudicated`,
    ),
    measured(
      `${label} labels the passes split on, movement or none`,
      split,
      `${manifest} passes.agreement.of - passes.agreement.kind`,
    ),
    measured(
      `${label} labels where both passes said movement and picked a different turn`,
      json(manifest).passes.adjudicated - split,
      `${manifest} passes.adjudicated - the split above (data/evals/setB2.test.ts counts both from the label files)`,
    ),
    sourced(`${label} comments with a movement`, r.n, `${file} n`),
    sourced(`${label} drawn right (approach street and movement)`, r.right, `${file} right`),
    sourced(`${label} refusals`, r.refusals, `${file} refusals`),
    sourced(`${label} wrong answers`, r.wrong, `${file} wrong`),
    measured(
      `${label} lower bound (%)`,
      Number((100 * r.lo).toFixed(1)),
      `${file} lo as a percent`,
    ),
    measured(
      `${label} upper bound (%)`,
      Number((100 * r.hi).toFixed(1)),
      `${file} hi as a percent`,
    ),
    sourced(`${label} comments with no movement`, r.noneN, `${file} noneN`),
    sourced(
      `${label} arrows drawn on comments with no movement`,
      r.falseDraws,
      `${file} falseDraws`,
    ),
    measured(
      `${label} false draw lower bound (%)`,
      Number((100 * r.falseLo).toFixed(1)),
      `${file} falseLo as a percent`,
    ),
    measured(
      `${label} false draw upper bound (%)`,
      Number((100 * r.falseHi).toFixed(1)),
      `${file} falseHi as a percent`,
    ),
    sourced(`${label} scorings recorded`, r.runs.length, `${file} runs, counted`),
    sourced(`${label} sha256`, r.sha256, `${file} sha256`),
    ...beforeTuning(`${label} before tuning`, file, "before"),
  ];
}

const partners = {
  Convex:
    /^(?:convex(?:\/|$)|@convex-dev\/|(?:\.\.\/|\.\/)*(?:convex\/)?_generated\/(?:api|server)$)/,
  AssemblyAI: /^assemblyai(?:\/|$)/,
  Sentry: /^@sentry\//,
  WorkOS: /^@workos-inc\//,
  Photon: /^@photon-ai\//,
  Mastra: /^@mastra\//,
};

/** The string constants each file exports, by name: "convex/a.ts" -> Map(name -> value). */
export function exportedStrings(file, source) {
  const found = new Map();
  for (const st of ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true).statements) {
    if (!ts.isVariableStatement(st)) continue;
    if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const d of st.declarationList.declarations)
      if (ts.isIdentifier(d.name) && d.initializer && ts.isStringLiteralLike(d.initializer))
        found.set(d.name.text, d.initializer.text);
  }
  return found;
}

/** A relative import's file, among the shipped files given: "./parse/x" -> "convex/parse/x.ts". */
function resolveImport(file, spec, exported) {
  if (!spec.startsWith(".")) return undefined;
  const parts = file.split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  const base = parts.join("/");
  // TypeScript maps an import ending in .js to the .ts file beside it.
  const stem = base.replace(/\.js$/, "");
  return [`${stem}.ts`, `${stem}.tsx`, base, `${base}/index.ts`].find((c) => exported.has(c));
}

// Use syntax nodes so a comment, example or prose reference is not an import.
export function partnerUses(file, source, exported = new Map()) {
  const hits = new Set();
  if (file.endsWith(".sh")) {
    if (/^\s*(?:npx\s+)?(?:convex|@convex-dev\/static-hosting)\s/m.test(source)) hits.add("Convex");
    if (/^\s*(?:npx\s+)?sentry-cli\s/m.test(source)) hits.add("Sentry");
    return [...hits];
  }
  const urls = new Map();
  function visit(node) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      (ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText() === "require"))
    ) {
      const spec = node.moduleSpecifier ?? node.arguments?.[0];
      if (spec && ts.isStringLiteralLike(spec)) {
        for (const [partner, pattern] of Object.entries(partners))
          if (pattern.test(spec.text)) hits.add(partner);
        // A URL constant imported from another shipped file counts where it is called.
        const from = resolveImport(file, spec.text, exported);
        const named = node.importClause?.namedBindings;
        if (from && named && ts.isNamedImports(named))
          for (const el of named.elements) {
            const value = exported.get(from).get((el.propertyName ?? el.name).text);
            if (value !== undefined) urls.set(el.name.text, value);
          }
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isStringLiteralLike(node.initializer)
    ) {
      urls.set(node.name.getText(), node.initializer.text);
    }
    if (
      (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
      ["fetch", "WebSocket"].includes(node.expression.getText()) &&
      node.arguments?.length
    ) {
      const found = urlOf(node.arguments[0], urls);
      // A host may end the text only when the text is a whole constant; a template's literal
      // start can run on into more host (`https://api.workos.com${suffix}`).
      const url = found && (found.whole ? found.text : found.text.replace(/[^/]*$/, ""));
      const host = (pattern) => url !== undefined && new RegExp(pattern + "(?:/|$)").test(url);
      if (host("^(?:https|wss)://[\\w.-]+\\.assemblyai\\.com")) hits.add("AssemblyAI");
      if (host("^https://api\\.workos\\.com")) hits.add("WorkOS");
      if (host("^https://[\\w.-]+\\.convex\\.(cloud|site)")) hits.add("Convex");
      if (host("^https://[\\w.-]+\\.sentry\\.io")) hits.add("Sentry");
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.getText() === "execFileSync" &&
      node.arguments[0]?.text === "npx" &&
      node.arguments[1]?.elements?.[0]?.text === "convex"
    )
      hits.add("Convex");
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return [...hits];
}

/**
 * The start of a fetch or WebSocket URL, and whether it is a whole string: a string, a known
 * constant, or a template whose text starts literally (not whole) or with a known constant
 * (`${API}${path}` starts with API, whole up to the next expression).
 * Known limits: a parameter that shadows a constant's name is read as the constant, and a host
 * built inside a template expression (`https://${host}/`) is not read at all.
 */
function urlOf(arg, urls) {
  const whole = (text) => (text === undefined ? undefined : { text, whole: true });
  if (ts.isIdentifier(arg)) return whole(urls.get(arg.text));
  if (ts.isTemplateExpression(arg)) {
    if (arg.head.text !== "") return { text: arg.head.text, whole: false };
    const first = arg.templateSpans[0];
    if (!ts.isIdentifier(first.expression)) return undefined;
    const value = urls.get(first.expression.text);
    if (value === undefined) return undefined;
    // Text after the constant and before the next expression may still extend the host.
    return {
      text: value + first.literal.text,
      whole: first.literal.text === "" || first.literal.text.startsWith("/"),
    };
  }
  return whole(arg.text);
}

function gatewayFacts() {
  const file = "data/evals/gateway/setB-result.json";
  const r = json(file);
  const t = r.disagreement;
  const label = "Model check on set B";
  return [
    sourced(`${label}: model`, r.model, `${file} model`),
    sourced(`${label}: runs`, r.runs, `${file} runs`),
    sourced(`${label}: answers changed`, t.changed, `${file} disagreement.changed`),
    measured(
      `${label}: changed to right`,
      t.fixedFromRefused + t.fixedFromWrong,
      `${file} disagreement.fixedFromRefused + fixedFromWrong`,
    ),
    sourced(`${label}: changed from right to wrong`, t.broke, `${file} disagreement.broke`),
    sourced(
      `${label}: arrows added with no movement`,
      t.falseDrawsAdded,
      `${file} disagreement.falseDrawsAdded`,
    ),
    sourced(`${label}: drawn right`, r.withModel.right, `${file} withModel.right`),
    measured(
      `${label}: lower bound (%)`,
      Number((100 * r.withModel.lo).toFixed(1)),
      `${file} withModel.lo as a percent`,
    ),
    measured(
      `${label}: upper bound (%)`,
      Number((100 * r.withModel.hi).toFixed(1)),
      `${file} withModel.hi as a percent`,
    ),
    ...gatewayTimes(),
    ...candidateFacts(),
  ];
}

/** The model tested against the live one, and the rule's verdict (docs/DECISIONS.md). */
function candidateFacts() {
  const dir = "data/evals/gateway/candidates/assemblyai-gemma-4-31b/";
  const setB = json(`${dir}setB-result.json`);
  const label = "Model tested against the live street check";
  return [
    sourced(`${label}: model`, setB.model, `${dir}setB-result.json model`),
    sourced(
      `${label}: drawn right on set B`,
      setB.withModel.right,
      `${dir}setB-result.json withModel.right`,
    ),
    sourced(
      `${label}: median on the dev set (ms)`,
      json(`${dir}dev-result.json`).latency.p50Ms,
      `${dir}dev-result.json latency.p50Ms`,
    ),
    sourced(`${label}: switch`, json(`${dir}compare.json`).switch, `${dir}compare.json switch`),
  ];
}

/** Call times on the dev set, timed from the recording laptop (data/evals/gateway/dev-result.json). */
function gatewayTimes() {
  const file = "data/evals/gateway/dev-result.json";
  const t = json(file).latency;
  if (!t) throw Error(`${file} has no call times: record the dev set again`);
  const label = "Model check call time on the dev set";
  return [
    sourced(`${label}: calls timed`, t.measured, `${file} latency.measured`),
    sourced(`${label}: median (ms)`, t.p50Ms, `${file} latency.p50Ms`),
    sourced(`${label}: percentile reported`, 95, "scripts/evals/run_gateway.ts latencyOf p95Ms"),
    sourced(`${label}: 95th percentile (ms)`, t.p95Ms, `${file} latency.p95Ms`),
    sourced(`${label}: slowest (ms)`, t.maxMs, `${file} latency.maxMs`),
    sourced(`${label}: over the site's wait`, t.overTimeout, `${file} latency.overTimeout`),
    sourced(`${label}: site's wait (ms)`, t.timeoutMs, `${file} latency.timeoutMs`),
  ];
}

function partnerFacts() {
  const files = trackedFiles().filter(isShipped).sort();
  if (!files.some((f) => f.startsWith("src/")) || !files.some((f) => f.startsWith("convex/"))) {
    throw Error("Missing app or backend source");
  }
  const exported = new Map(files.map((f) => [f, exportedStrings(f, read(f))]));
  const uses = files.map((f) => [f, partnerUses(f, read(f), exported)]);
  console.log(`facts: scanned ${files.length} shipped files`);
  return Object.keys(partners).map((partner) => {
    const paths = uses.filter(([, hits]) => hits.includes(partner)).map(([path]) => path);
    return {
      ...measured(
        `${partner} files`,
        paths.length,
        "npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)",
      ),
      files: paths,
    };
  });
}

function otherFacts() {
  const smoke = "e2e-live/smoke.spec.ts";
  const guard = "scripts/check-workflows.mjs";
  const workflow = read(guard);
  const ci = read(".github/workflows/ci.yml");
  const scripts = json("package.json").scripts;
  const checks = [...read("README.md").matchAll(/^npm run (check:\w+)/gm)].filter(
    ([, name]) => scripts[name] && ci.includes(scripts[name] + " --selftest"),
  );
  const digests = ["ci", "live", "deploy"].flatMap(
    (file) => read(`.github/workflows/${file}.yml`).match(/@sha256:[a-f0-9]{64}/g) ?? [],
  );
  const suite = read(smoke);
  const widths = JSON.parse(read(smoke).match(/for \(const width of (\[[\d, ]+\])\)/)[1]);
  const browserCases = workflow
    .split('"a browser job outside the Playwright container fails"')[1]
    .split("let failed")[0];
  return [
    measured(
      "Documented guards with selftests",
      checks.length,
      "README.md check commands matched to package.json scripts and .github/workflows/ci.yml --selftest steps",
    ),
    measured(
      "Self-hosted typefaces",
      read("src/styles/fonts.css").match(/src: url\("@fontsource-variable\//g).length,
      "src/styles/fonts.css Fontsource URLs",
    ),
    measured(
      "Health internal actions",
      read("convex/health.ts").match(/= internalAction\(/g).length,
      "convex/health.ts internalAction declarations",
    ),
    measured(
      "Browser image digests",
      new Set(digests).size,
      ".github/workflows/{ci,live,deploy}.yml distinct image digests",
    ),
    measured(
      "Deploy secrets",
      new Set(read(".github/workflows/deploy.yml").match(/secrets\.\w+/g)).size,
      ".github/workflows/deploy.yml distinct secret references",
    ),
    measured(
      "Minimum hashed asset cache (years)",
      Number(suite.match(/toBeGreaterThanOrEqual\((\d+)\)/)[1]) / (365 * 86400),
      `${smoke} minimum max-age in seconds divided by seconds in a 365-day year`,
    ),
    measured(
      "Allowed console errors",
      JSON.parse(suite.match(/expect\(errors\).toEqual\((\[\])\)/)[1]).length,
      `${smoke} expected errors array length`,
    ),
    sourced(
      "Missing page label",
      Number(read("src/routes/pages/NotFoundPage.tsx").match(/Error (\d+)/)[1]),
      "src/routes/pages/NotFoundPage.tsx Eyebrow",
    ),
    sourced(
      "Reported apt mirror status",
      Number(workflow.match(/apt mirror (\d+)/)[1]),
      `${guard} apt mirror comment (no run log)`,
    ),
    sourced(
      "Browser runner user",
      Number(workflow.match(/const RUNNER_UID = "(\d+)"/)[1]),
      `${guard} RUNNER_UID`,
    ),
    measured(
      "Browser workflow violations in the selftest",
      browserCases.match(/\bfalse,/g).length,
      `${guard} selftest browser cases with shouldPass false`,
    ),
    ...widths.map((w, i) =>
      sourced(`Live smoke width (px), case ${i + 1}`, w, `${smoke} width loop`),
    ),
    measured(
      "Registered Convex components",
      read("convex/convex.config.ts").match(/^app\.use\(/gm).length,
      "convex/convex.config.ts app.use calls",
    ),
    ...workflowFacts(),
  ];
}

/** The GitHub workflows, their jobs and their pinned steps, read from the workflow files. */
function workflowFacts() {
  const dir = ".github/workflows";
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  let jobs = 0;
  let uses = 0;
  for (const f of files) {
    const text = read(`${dir}/${f}`);
    const body = text.split(/^jobs:\n/m)[1];
    if (body === undefined) throw Error(`${dir}/${f} has no jobs`);
    jobs += body.match(/^  [\w-]+:\s*(?:#.*)?$/gm)?.length ?? 0;
    // Each step's own reference, not the rest of its line, must name a digest.
    const steps = [...text.matchAll(/^\s*(?:-\s+)?uses:\s*["']?([^\s"'#]+)/gm)].map((m) => m[1]);
    const loose = steps.filter((ref) => !/@[0-9a-f]{40}$|@sha256:[0-9a-f]{64}$/.test(ref));
    if (loose.length) throw Error(`${dir}/${f} has a step not pinned to a digest: ${loose[0]}`);
    uses += steps.length;
  }
  return [
    measured("GitHub workflows", files.length, `${dir}/*.yml and *.yaml file count`),
    measured("Workflow jobs", jobs, `${dir} top-level jobs`),
    measured("Pinned workflow steps", uses, `${dir} uses: steps, each pinned to a digest`),
  ];
}

/** Test counts hackathon.md quotes: what CI printed for one named commit, not today's count. */
function ciFacts() {
  const run = "GitHub Actions run 50738286550, CI on main at cbba820 (2026-12-21)";
  return [
    sourced(
      "Unit tests passed in CI at cbba820",
      2965,
      `${run}, the Unit tests job's Vitest total`,
    ),
    sourced(
      "End-to-end suite passed in CI at cbba820",
      155,
      `${run}, the End-to-end job's Playwright total, the seed step included`,
    ),
  ];
}

// These are frozen quotations, never a way to learn new allowed values from the copy.
function unverified() {
  const items = [
    ["README.md", "one public query", "The backend now exports additional queries"],
    ["README.md", "one internal mutation", "The backend now exports additional mutations"],
    ["docs/BUILD-LOG.md", "2 planted in the real files", "No saved mutation run"],
    ["docs/BUILD-LOG.md", "10 planted violations, each caught", "No matching deploy test report"],
    ["docs/BUILD-LOG.md", "passes 3 of 3 on the live URL", "No saved live run"],
    ["docs/BUILD-LOG.md", "fails 2 of 3 against a deployment with no site", "No saved control run"],
    [
      "docs/BUILD-LOG.md",
      "one Playwright smoke test",
      "The starter home spec contains a browser test and an HTTP test",
    ],
  ];
  return items
    .filter(([file, value]) => read(file).includes(value))
    .map(([file, value, reason]) => ({
      name: reason,
      value,
      tag: "NOT VERIFIED",
      source: file,
    }));
}

/**
 * /proof's scorecard adds the corners up. The sum is as sure as its least sure part, and on file
 * as of its oldest corner's day, like totalAsOf in src/components/freshness.ts: a later day would
 * date one corner's records by another corner's bake.
 */
export function cornersTotal(counts) {
  return {
    ...(counts.every((f) => f.tag === "MEASURED") ? measured : sourced)(
      "Crash records at all corners",
      counts.reduce((sum, f) => sum + f.value, 0),
      `sum of ${counts.map((f) => `"${f.name}"`).join(", ")}`,
    ),
    asOf: counts.map((f) => f.asOf).sort()[0],
  };
}

async function generate() {
  const slugs = readdirSync("data/corners")
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => f.slice(0, -5));
  if (!slugs.length) throw Error("No corner files");
  const { CORNER_SLUGS } = await load("./src/routes/corners.ts");
  const corners = slugs.flatMap(cornerFacts);
  const counts = corners.filter((f) => f.name.endsWith(" crash records"));
  if (counts.length !== slugs.length) throw Error("A corner has no crash record count");
  const facts = [
    measured("Snapshot corners", slugs.length, "data/corners/*.json file count"),
    measured("Routed corners", CORNER_SLUGS.length, "src/routes/corners.ts CORNER_SLUGS length"),
    ...corners,
    cornersTotal(counts),
    ...(await speechFacts()),
    ...textFacts(),
    ...heldOutFacts(),
    ...gatewayFacts(),
    ...partnerFacts(),
    ...otherFacts(),
    ...ciFacts(),
    ...unverified(),
  ];
  console.log(`facts: ${slugs.length} corners, ${facts.length} facts`);
  const md = [
    "# Sorry Wave facts",
    "Run `npm run facts` to update both files. Run `npm run facts -- --check` and `npm run check:facts` to check them.",
    "MEASURED values come from a local calculation. SOURCED values come from the named field. NOT VERIFIED entries quote existing copy without supporting results.",
    "Partner counts include each shipped file once per partner, including type imports and CLI calls. They do not measure live requests.",
    ...facts.map(
      ({ name, value, tag, source, files }) =>
        `- **${name}**: ${value} (${tag}). \`${source}\`` +
        (files?.length ? "\n" + files.map((f) => `  - \`${f}\``).join("\n") : ""),
    ),
  ].join("\n\n");
  return {
    "docs/facts.json": await format(JSON.stringify(facts), { parser: "json", printWidth: 100 }),
    "docs/FACTS.md": await format(md, { parser: "markdown", printWidth: 100 }),
  };
}

export function staleFiles(outputs, reader = read) {
  return Object.keys(outputs).filter((path) => reader(path) !== outputs[path]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outputs = await generate();
  if (process.argv.includes("--check")) {
    const stale = staleFiles(outputs, (f) => (existsSync(f) ? read(f) : null));
    for (const file of stale) console.error(`Stale or missing ${file}. Run npm run facts.`);
    console.log(`facts: checked ${Object.keys(outputs).join(" and ")}`);
    process.exitCode = stale.length ? 1 : 0;
  } else {
    mkdirSync("docs", { recursive: true });
    for (const [file, text] of Object.entries(outputs)) writeFileSync(file, text);
  }
}

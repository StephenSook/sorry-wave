// Wired-or-cut guard.
// 1. Every partner id in the "Partner stack" line of hackathon.md must have
//    evidence in shipped code (an import or a host call), per the table below.
// 2. Every variable name in .env.example must be read somewhere, and every
//    variable the code reads must be listed in .env.example (or be a standard
//    name set by a tool).
// 3. Every vendor name on a judge-facing surface (README.md, hackathon.md,
//    docs/*.md, index.html, the app's .tsx copy, package.json's description and,
//    with --about-file, the repository's GitHub About text) must be invoked by
//    product code (src/, convex/, kernel/ or scripts/deploy.sh). One direction
//    only: a vendor the code calls need not be named. A mention that is not a
//    product claim needs an exception naming its file, an exact phrase and a reason.
//    Without --about-file the run says the About text was not checked.
// 4. The reverse of 1: every partner shipped code uses (docs/facts.json's measured
//    "<Partner> files" counts) must be listed in hackathon.md's Partner stack and have a
//    row in README.md's partner table, and each row's call must be on the line it cites.
// 5. Every Convex component convex/convex.config.ts installs (`app.use(name`) must have a README
//    partner table row whose call is that line, and every @convex-dev package package.json
//    depends on must be installed there. README.md must say "Vector search is not used" exactly
//    while no shipped code defines a vector index or runs a vector search, and must not say it
//    once one does.
// 6. Every sentence on the privacy page must have a proof in scripts/privacy-evidence.json that
//    still holds in the code (scripts/privacy-claims.mjs).
// 7. SECURITY.md and the support page must both send a security problem to GitHub's private
//    form, never to an issue that asks for one. Whether the form is open is a repository
//    setting this cannot read (checked by hand: on since 2026-12-20).
// 8. hackathon.md stays short enough to read in one go (LOG_LIMIT). The detail of each session
//    goes to docs/BUILD-LOG.md, which rule 3 reads like every file in docs/.
// Usage: node scripts/check-claims.mjs [--selftest] [--about-file <path>]
import { runCheck } from "./check-cli.mjs";
import {
  PRIVACY_EVIDENCE,
  PRIVACY_PAGE,
  privacyLines,
  privacyProblems,
} from "./privacy-claims.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Evidence each partner or vendor id needs: an import, a call to the vendor's API
 * host, a CLI call or a model id. A regex is matched against shipped source. An
 * empty list means no call pattern is known yet, so a claim fails until one is added.
 */
const PARTNER_EVIDENCE = {
  convex: [/from\s+["']convex\//],
  sentry: [/from\s+["']@sentry\//, /\bnpx\s+sentry(?:-cli)?\s+(?:release|sourcemaps)\b/],
  workos: [/from\s+["']@workos-inc\/node["']/],
  assemblyai: [
    /from\s+["']assemblyai(\/[a-z]+)?["']/,
    /streaming\.assemblyai\.com/,
    /api\.assemblyai\.com/,
  ],
  entire: "entire",
  mastra: [/from\s+["']@mastra\//],
  composio: [/from\s+["']@composio\//],
  daytona: [/from\s+["']@daytona(?:io)?\/sdk/, /api\.daytona\.(?:io|com)/],
  supermemory: [/from\s+["']supermemory["']/, /api\.supermemory\.ai/],
  photon: [/from\s+["']@photon-ai\//, /api\.photon\.codes/],
  treg: [/treg\.to\/call\//],
  anchorbrowser: [/from\s+["']anchorbrowser["']/, /api\.anchorbrowser\.io/],
  firecrawl: [
    /from\s+["']@mendable\/firecrawl-js["']/,
    /from\s+["']@firecrawl\/firecrawl-convex["']/,
    /api\.firecrawl\.dev/,
  ],
  tinyfish: [/agent\.tinyfish\.ai/],
  apify: [/from\s+["']apify(?:-client)?["']/, /api\.apify\.com/],
  instabox: [],
  // A test tool only (cloud device runs of the native apps): no product code may claim it.
  revyl: [],
  hedra: [/api\.hedra\.com/],
  openai: [/from\s+["'](?:openai|@ai-sdk\/openai)["']/, /api\.openai\.com/],
  gpt: [/["'`]gpt-[\w.-]+["'`]/],
  codex: [/["'`](?:gpt-[\w.-]*codex[\w.-]*|codex-[\w.-]+)["'`]/],
  anthropic: [/from\s+["'](?:@anthropic-ai\/sdk|@ai-sdk\/anthropic)["']/, /api\.anthropic\.com/],
  claude: [/["'`]claude-[\w.-]+["'`]/],
  gemini: [
    /from\s+["'](?:@google\/genai|@google\/generative-ai|@ai-sdk\/google)["']/,
    /generativelanguage\.googleapis\.com/,
    // A Gemini model named in a request, as the AssemblyAI LLM Gateway takes it.
    /["'`]gemini-[\w.-]+["'`]/,
  ],
  grok: [/from\s+["']@ai-sdk\/xai["']/, /api\.x\.ai/],
  elevenlabs: [/from\s+["']@elevenlabs\//, /api\.elevenlabs\.io/],
  cartesia: [/from\s+["']@cartesia\//, /api\.cartesia\.ai/],
  deepgram: [/from\s+["']@deepgram\//, /api\.deepgram\.com/],
  whisper: [/["'`]whisper-[\w.-]+["'`]/],
  vercel: [/from\s+["']@vercel\//, /\bvercel\s+deploy\b/],
  supabase: [/from\s+["']@supabase\//, /\.supabase\.co\b/],
  mapbox: [/from\s+["'](?:mapbox-gl|@mapbox\/[\w-]+)["']/, /api\.mapbox\.com/],
  googlemaps: [
    /from\s+["'](?:@googlemaps\/[\w-]+|@vis\.gl\/react-google-maps)["']/,
    /maps\.googleapis\.com/,
  ],
};

/** Vendor names checked on every surface, each with its key in PARTNER_EVIDENCE. */
const VENDOR_NAMES = {
  Convex: "convex",
  Sentry: "sentry",
  WorkOS: "workos",
  AssemblyAI: "assemblyai",
  Entire: "entire",
  Mastra: "mastra",
  Composio: "composio",
  Daytona: "daytona",
  Supermemory: "supermemory",
  Photon: "photon",
  Treg: "treg",
  "Anchor Browser": "anchorbrowser",
  Firecrawl: "firecrawl",
  TinyFish: "tinyfish",
  Apify: "apify",
  Instabox: "instabox",
  Revyl: "revyl",
  Hedra: "hedra",
  OpenAI: "openai",
  GPT: "gpt",
  Codex: "codex",
  Anthropic: "anthropic",
  Claude: "claude",
  Gemini: "gemini",
  Grok: "grok",
  ElevenLabs: "elevenlabs",
  Cartesia: "cartesia",
  Deepgram: "deepgram",
  Whisper: "whisper",
  Vercel: "vercel",
  Supabase: "supabase",
  Mapbox: "mapbox",
  "Google Maps": "googlemaps",
};

const ENTIRE_REASON =
  "Entire is the dev tool that records coding sessions; it ships no product code, and" +
  " the partner rule checks it through .entire/settings.json";
const REVYL_REASON =
  "Revyl ran the native builds on cloud devices for the checks in ios/NOTES.md and" +
  " android/NOTES.md; it ships no product code";
const NOT_USED_REASON = 'listed under "Considered and not used": says the vendor is not used';
const TEST_VOICES_REASON =
  "names the text-to-speech services that generated the labelled test recordings in" +
  " fixtures/speech/ (generated speech, not human); the product never calls them";
const TEST_VOICES_PHRASE = "19 stock voices (macOS, ElevenLabs, Cartesia and Deepgram";

/**
 * Surface mentions of a vendor that are not product claims. Each one covers only
 * its vendor, only inside its phrase, only in its file, and fails when the phrase
 * is gone. Runs of spaces in a phrase match any whitespace, so rewrapping is safe.
 */
const SETB_LABELLERS_REASON =
  "names the models that labelled set B (data/evals/setB/manifest.json passes.first and" +
  " passes.second), to show they are not the model being scored; the product never calls them";

const VENDOR_EXCEPTIONS = [
  {
    file: "README.md",
    name: "Revyl",
    phrase: "Revyl ran the native iOS and Android builds on its cloud devices",
    reason: REVYL_REASON,
  },
  {
    file: "docs/BUILD-LOG.md",
    name: "Revyl",
    phrase:
      "**Revyl (testing only):** the iOS simulator build and the Android debug and signed" +
      " release builds ran on Revyl cloud devices against the production Convex deployment." +
      " Every run's link and what it showed are in `ios/NOTES.md` and `android/NOTES.md`." +
      " Revyl ships no product code, so it is not in the Partner stack.",
    reason: REVYL_REASON,
  },
  {
    file: "docs/BUILD-LOG.md",
    name: "Revyl",
    phrase: "credit Revyl as test tooling only",
    reason: REVYL_REASON,
  },
  {
    file: "src/routes/pages/ProofPage.tsx",
    name: "Codex",
    phrase: "Labels by Codex and Claude, not by this model.",
    reason: SETB_LABELLERS_REASON,
  },
  {
    file: "src/routes/pages/ProofPage.tsx",
    name: "Claude",
    phrase: "Labels by Codex and Claude, not by this model.",
    reason: SETB_LABELLERS_REASON,
  },
  {
    file: "README.md",
    name: "Entire",
    phrase: "Coding sessions are recorded with Entire (`.entire/settings.json`)",
    reason: ENTIRE_REASON,
  },
  {
    file: "README.md",
    name: "Entire",
    phrase: "Entire (session checkpoints)",
    reason: ENTIRE_REASON,
  },
  // The two header lines hackathon.md and the full log share.
  ...["hackathon.md", "docs/BUILD-LOG.md"].flatMap((file) => [
    {
      file,
      name: "Entire",
      phrase: "**Partner stack:** convex, workos, photon, mastra, assemblyai, entire",
      reason: ENTIRE_REASON,
    },
    {
      file,
      name: "Entire",
      phrase:
        "**Entire:** build tooling: coding sessions are recorded as checkpoints in a separate" +
        " private repository; public commits carry an `Entire-Checkpoint` id" +
        " (`.entire/settings.json`)",
      reason: ENTIRE_REASON,
    },
  ]),
  {
    file: "docs/BUILD-LOG.md",
    name: "Entire",
    phrase:
      "Entire session capture enabled with checkpoints sent to a separate private repo" +
      " (`.entire/settings.json`)",
    reason: ENTIRE_REASON,
  },
  {
    file: "README.md",
    name: "Supermemory",
    phrase: "- Supermemory: stories are structured rows",
    reason: NOT_USED_REASON,
  },
  {
    file: "README.md",
    name: "Daytona",
    phrase: "- Daytona: the app runs no untrusted code.",
    reason: NOT_USED_REASON,
  },
  {
    file: "README.md",
    name: "Treg",
    phrase: "- Treg: every data source is free and needs no key.",
    reason: NOT_USED_REASON,
  },
  {
    file: "README.md",
    name: "Instabox",
    phrase: "- Instabox: no job in the product.",
    reason: NOT_USED_REASON,
  },
  {
    file: "README.md",
    name: "Hedra",
    phrase: "- Hedra: nothing in the product is generated media.",
    reason: NOT_USED_REASON,
  },
  {
    file: "docs/FACTS.md",
    name: "Codex",
    phrase:
      "**Set B labels**: labelled blind by two AI models, Codex and Claude, which agreed on 282 of 300; a third Claude read settled the other 18",
    reason:
      "Identifies who labeled the public evaluation comments. The app runs the local grammar.",
  },
  {
    file: "docs/FACTS.md",
    name: "Claude",
    phrase:
      "**Set B labels**: labelled blind by two AI models, Codex and Claude, which agreed on 282 of 300; a third Claude read settled the other 18",
    reason:
      "Identifies who labeled the public evaluation comments. The app runs the local grammar.",
  },
  {
    file: "docs/FACTS.md",
    name: "Codex",
    phrase:
      "**Set B2 (held out) labels**: labelled blind by two AI models, Codex and Claude, which split on movement or none for 11 of 300 comments and picked a different turn for 1 more; a third Claude read settled those 12",
    reason:
      "Identifies who labeled the held-out evaluation comments. The app runs the local grammar.",
  },
  {
    file: "docs/FACTS.md",
    name: "Claude",
    phrase:
      "**Set B2 (held out) labels**: labelled blind by two AI models, Codex and Claude, which split on movement or none for 11 of 300 comments and picked a different turn for 1 more; a third Claude read settled those 12",
    reason:
      "Identifies who labeled the held-out evaluation comments. The app runs the local grammar.",
  },
  {
    file: "docs/BUILD-LOG.md",
    name: "Firecrawl",
    phrase:
      "a Convex action searched official agency sites with the Firecrawl component and read" +
      " each page it found",
    reason:
      "history: the log records the corner work panel, run in production and cut on" +
      " 2026-12-18; no shipped code calls Firecrawl since",
  },
  ...["ElevenLabs", "Cartesia", "Deepgram"].map((name) => ({
    file: "docs/BUILD-LOG.md",
    name,
    phrase: TEST_VOICES_PHRASE,
    reason: TEST_VOICES_REASON,
  })),
];

/** Names read by tools, not by this code, with the reason. */
const TOOL_READ = {
  CONVEX_DEPLOYMENT: "read by the Convex CLI",
};
/** Names the code may read without listing them in .env.example. */
const STANDARD = new Set([
  "CI",
  "MODE",
  "DEV",
  "PROD",
  "SSR",
  "BASE_URL",
  "LIVE_URL",
  "STATIC_HOSTING_BASE_PATH",
  // Set by GitHub Actions on every run (scripts/last-deploy.mjs).
  "GITHUB_TOKEN",
  "GITHUB_REPOSITORY",
  "GITHUB_RUN_ID",
  "GITHUB_RUN_ATTEMPT",
]);

/** Fewest judge-facing surface files a real run may scan before it counts as vacuous. */
const MIN_SURFACES = 4;

/** The surfaces that describe the clerk, each of which must name its WorkOS environment. */
export const WORKOS_ENV_PHRASE = "WorkOS staging (test) environment";
const WORKOS_ENV_FILES = [
  "README.md",
  "SECURITY.md",
  "hackathon.md",
  "docs/BUILD-LOG.md",
  "docs/data-flow.md",
  "src/routes/pages/ProofPage.tsx",
  PRIVACY_PAGE,
];
const WORKOS_PRODUCTION = /\bWorkOS(?:'s)?\s+prod(?:uction)?\b|\bprod(?:uction)?\s+WorkOS\b/i;

/**
 * The clerk runs on WorkOS's staging (test) environment: every surface that describes it says
 * so, and no surface calls it production WorkOS. Words split by a line break still count.
 */
export function workosEnvProblems(surfaces) {
  const problems = [];
  const texts = new Map(surfaces.map(([f, t]) => [f, t.replace(/\s+/g, " ")]));
  for (const f of WORKOS_ENV_FILES) {
    if (!texts.has(f)) problems.push(`${f} was not scanned for the WorkOS environment`);
    else if (!texts.get(f).includes(WORKOS_ENV_PHRASE))
      problems.push(`${f} does not say the clerk runs in the ${WORKOS_ENV_PHRASE}`);
  }
  for (const [f, t] of texts) {
    const m = WORKOS_PRODUCTION.exec(t);
    if (m) problems.push(`${f} says "${m[0]}"; the clerk runs in the ${WORKOS_ENV_PHRASE}`);
  }
  return problems;
}

/** Judge-facing surfaces: the docs, the page shell and the app's user-visible copy. */
export function isSurface(f) {
  return (
    f === "README.md" ||
    f === "hackathon.md" ||
    f === "index.html" ||
    /^docs\/.+\.md$/.test(f) ||
    (/^src\/.+\.tsx$/.test(f) && !/\.test\.tsx$/.test(f) && !f.startsWith("src/test/"))
  );
}

const PACKAGE_DESCRIPTION = "package.json description";
const ABOUT_TEXT = "GitHub About text";

/** package.json's description and, when it was read, the repository's GitHub About text. */
export function metaSurfaces(packageJson, aboutText) {
  const description = JSON.parse(packageJson).description;
  const surfaces = [[PACKAGE_DESCRIPTION, typeof description === "string" ? description : ""]];
  if (aboutText !== undefined) surfaces.push([ABOUT_TEXT, aboutText]);
  return surfaces;
}

/** The --about-file value: undefined when the flag is absent, an error when it has no path. */
export function aboutFileArg(argv) {
  const i = argv.indexOf("--about-file");
  if (i === -1) return undefined;
  const path = argv[i + 1];
  if (!path || path.startsWith("--")) return { error: "--about-file needs a path" };
  return { path };
}

/** Where a vendor named on a surface must be invoked: product code and the deploy script. */
export function isEvidenceSource(f) {
  return isShipped(f) && (/^(src|convex|kernel)\//.test(f) || f === "scripts/deploy.sh");
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-insensitive and word-bounded: no letter or digit may touch either end. */
export function nameRegex(name) {
  const body = name.trim().split(/\s+/).map(escapeRe).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "giu");
}

/** An exact phrase, except that any run of whitespace matches any other. */
function phraseRegex(phrase) {
  return new RegExp(phrase.trim().split(/\s+/).map(escapeRe).join("\\s+"), "g");
}

function codeRules(name) {
  const rule = PARTNER_EVIDENCE[VENDOR_NAMES[name]];
  return Array.isArray(rule) ? rule : [];
}

/**
 * Vendor names on the surfaces that no shipped code invokes, outside an exception
 * phrase. `surfaces` and `evidence` are [file, text] pairs. Returns the problems
 * and every match found, with how it was settled.
 */
export function vendorProblems(surfaces, evidence, exceptions = VENDOR_EXCEPTIONS) {
  const problems = [];
  const found = [];
  if (surfaces.length < MIN_SURFACES) {
    problems.push(`${surfaces.length} surface files scanned, expected at least ${MIN_SURFACES}`);
    return { problems, found };
  }
  const texts = new Map(surfaces);

  const covered = [];
  for (const ex of exceptions) {
    const where = `exception for ${ex.name} in ${ex.file}`;
    if (!VENDOR_NAMES[ex.name]) {
      problems.push(`${where}: ${ex.name} is not a checked vendor name`);
      continue;
    }
    if (!ex.reason) problems.push(`${where}: gives no reason`);
    if (!nameRegex(ex.name).test(ex.phrase)) {
      problems.push(`${where}: its phrase does not name ${ex.name}`);
      continue;
    }
    const text = texts.get(ex.file);
    const spans = text === undefined ? [] : [...text.matchAll(phraseRegex(ex.phrase))];
    if (spans.length === 0) {
      problems.push(`${where}: phrase "${ex.phrase}" is not in ${ex.file}, so it covers nothing`);
      continue;
    }
    for (const m of spans) {
      covered.push({ ...ex, start: m.index, end: m.index + m[0].length });
    }
  }

  const evidenceFor = new Map();
  const evidenceOf = (name) => {
    if (!evidenceFor.has(name)) {
      const rules = codeRules(name);
      evidenceFor.set(name, evidence.find(([, src]) => rules.some((re) => re.test(src)))?.[0]);
    }
    return evidenceFor.get(name);
  };

  for (const [file, text] of surfaces) {
    for (const name of Object.keys(VENDOR_NAMES)) {
      for (const m of text.matchAll(nameRegex(name))) {
        const line = text.slice(0, m.index).split("\n").length;
        const end = m.index + m[0].length;
        const hit = evidenceOf(name);
        if (hit) {
          found.push({ file, line, name, how: `evidence ${hit}` });
          continue;
        }
        const ex = covered.find(
          (c) => c.file === file && c.name === name && c.start <= m.index && end <= c.end,
        );
        if (ex) {
          found.push({ file, line, name, how: `exception: ${ex.reason}` });
          continue;
        }
        found.push({ file, line, name, how: "NO EVIDENCE" });
        problems.push(
          `${file}:${line} names ${name}, but no shipped code invokes it` +
            " (wire the call, reword the text, or add an exception with a reason)",
        );
      }
    }
  }
  if (found.length === 0)
    problems.push("no vendor name found on any surface, so this proved nothing");
  return { problems, found };
}

const SHIPPED =
  /^(src|convex|scripts|kernel\/src)\/.*\.(ts|tsx|mjs|js|sh|rs)$|^[a-z.]+\.config\.ts$/;

/** Shipped source: the app, backend and scripts, never tests or the guards themselves. */
export function isShipped(f) {
  return (
    SHIPPED.test(f) &&
    !/\.test\.(ts|tsx|mjs|js)$/.test(f) &&
    !/(^|\/)test\.setup\.ts$/.test(f) &&
    !f.startsWith("src/test/") &&
    !f.startsWith("scripts/check-") &&
    f !== "scripts/facts.mjs" &&
    !f.startsWith("convex/_generated/")
  );
}

export function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => f && existsSync(f));
}

export function partnerIds(hackathonMd) {
  const line = hackathonMd.split("\n").find((l) => l.includes("**Partner stack:**"));
  if (!line) throw new Error("hackathon.md has no Partner stack line");
  const ids = line
    .split("**Partner stack:**")[1]
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (ids.length === 0) throw new Error("hackathon.md Partner stack line names no partner");
  return ids;
}

/** Partners shipped code uses: docs/facts.json's measured "<Partner> files" counts above 0. */
export function usedPartners(factsJson) {
  const rows = JSON.parse(factsJson).filter(
    (f) => f.tag === "MEASURED" && / files$/.test(f.name) && /partnerUses/.test(f.source),
  );
  if (rows.length === 0) throw new Error("docs/facts.json has no partner file counts");
  return rows.filter((f) => f.value > 0).map((f) => f.name.replace(/ files$/, ""));
}

/** The README's "Partners used" section, up to the next level-2 heading. */
export function partnersSection(readme) {
  const start = readme.indexOf("\n## Partners used\n");
  if (start < 0) throw new Error('README.md has no "## Partners used" section');
  const end = readme.indexOf("\n## ", start + 1);
  return readme.slice(start, end < 0 ? undefined : end);
}

/** Rows of the partner table: | Partner | `call` | `file:line` | what it does | */
export function partnerRows(section) {
  const rows = [];
  for (const line of section.split("\n")) {
    const m = /^\|\s*([A-Za-z]+)\s*\|\s*`([^`]+)`\s*\|\s*`([^`:\s]+):(\d+)`\s*\|/.exec(line);
    if (m) rows.push({ partner: m[1], call: m[2], file: m[3], line: Number(m[4]) });
  }
  return rows;
}

/**
 * The reverse of rule 1: a partner shipped code uses must be claimed, in hackathon.md's
 * Partner stack and in a README partner table row. Every row's call must also appear on
 * the line it cites, so the table cannot drift from the code.
 */
export function claimProblems(used, stackIds, rows, readLine) {
  const problems = [];
  for (const name of used) {
    if (!stackIds.includes(name.toLowerCase()))
      problems.push(
        `shipped code uses ${name}, but hackathon.md's Partner stack does not list ${name.toLowerCase()}`,
      );
    if (!rows.some((r) => r.partner === name))
      problems.push(`shipped code uses ${name}, but README.md's partner table has no ${name} row`);
  }
  for (const { partner, call, file, line } of rows) {
    const text = readLine(file, line);
    if (text === undefined)
      problems.push(`README.md cites ${file}:${line} for ${partner}, which does not exist`);
    else if (!text.includes(call))
      problems.push(
        `README.md cites ${file}:${line} for ${partner}, but that line does not contain ${call}`,
      );
  }
  return problems;
}

/**
 * The components convex.config.ts installs: each top-level `app.use(name, ...)` statement, read
 * with the TypeScript parser so a commented-out or nested call never counts, with its line and
 * the module `name` is imported from.
 */
export function componentInstalls(config) {
  const sf = ts.createSourceFile("convex.config.ts", config, ts.ScriptTarget.Latest, true);
  const from = new Map();
  const installs = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && st.importClause?.name) {
      from.set(st.importClause.name.text, st.moduleSpecifier.text);
    }
    if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
    const call = st.expression;
    const [first] = call.arguments;
    if (call.expression.getText(sf) !== "app.use" || !first || !ts.isIdentifier(first)) continue;
    installs.push({
      name: first.text,
      line: sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1,
      module: from.get(first.text),
    });
  }
  return installs;
}

/** The names convex.config.ts installs, in order. */
export function installedComponents(config) {
  return componentInstalls(config).map((c) => c.name);
}

/** The @convex-dev packages package.json depends on. */
export function convexComponentDeps(packageJson) {
  return Object.keys(JSON.parse(packageJson).dependencies ?? {}).filter((n) =>
    n.startsWith("@convex-dev/"),
  );
}

/**
 * Rule 5, components: every installed component has a README row citing the line of its
 * `app.use` call, and every @convex-dev dependency is imported and installed there.
 */
export function componentProblems(config, deps, rows) {
  const problems = [];
  const installs = componentInstalls(config);
  for (const { name, line } of installs) {
    const call = new RegExp(`^app\\.use\\(${name}[,)]`);
    if (
      !rows.some(
        (r) => r.file === "convex/convex.config.ts" && r.line === line && call.test(r.call),
      )
    )
      problems.push(
        `convex/convex.config.ts:${line} installs ${name}, but README.md's partner table has no row citing that line`,
      );
  }
  for (const dep of deps) {
    if (!installs.some((c) => c.module === `${dep}/convex.config`))
      problems.push(
        `package.json depends on ${dep}, but convex/convex.config.ts does not install it`,
      );
  }
  return problems;
}

export const NO_VECTOR = "Vector search is not used";
// Dot or bracket access: `.vectorIndex(` and `["vectorIndex"](` both count.
const VECTOR_USE = [
  /(?:\.|\[\s*["'`])vectorIndex\b/,
  /(?:\.|\[\s*["'`])vectorSearch\b/,
  /\bdefineMastraNativeVectorTable\(/,
];

/** Rule 5, vector search: README says it is not used exactly while no shipped code uses it. */
export function vectorProblems(sources, readme) {
  const hit = sources.find(([, src]) => VECTOR_USE.some((re) => re.test(src)));
  const says = readme.includes(NO_VECTOR);
  if (!hit && !says)
    return [`no shipped code uses vector search, so README.md must say "${NO_VECTOR}"`];
  if (hit && says) return [`${hit[0]} uses vector search, but README.md says "${NO_VECTOR}"`];
  return [];
}

function readLineOf(file, line) {
  if (!existsSync(file)) return undefined;
  return readFileSync(file, "utf8").split("\n")[line - 1];
}

export function envNamesInExample(text) {
  return text
    .split("\n")
    .map((l) => l.match(/^([A-Z][A-Z0-9_]*)=/))
    .filter(Boolean)
    .map((m) => m[1]);
}

// Convex's typed env object, imported from its generated server file.
const TYPED_ENV =
  /import\s*\{[^}]*\benv\b[^}]*\}\s*from\s*["'][./]*_generated\/server(?:\.js)?["']/;

/** Env names a JS or TS source reads: by dot, by quoted bracket or by destructuring. */
// `app.env.NAME` is a Convex app binding its env var to a component (convex/convex.config.ts).
// A bare `env.NAME` counts only in a file that imports Convex's env object.
export function jsEnvReads(source) {
  const bare = TYPED_ENV.test(source) ? "|(?<![\\w$.])env" : "";
  const object = `(?:process\\.env|import\\.meta\\.env|\\bapp\\.env${bare})`;
  const direct = new RegExp(
    object + "(?:\\.([A-Z][A-Z0-9_]*)|\\[\\s*[\"'`]([A-Z][A-Z0-9_]*)[\"'`]\\s*\\])",
    "g",
  );
  const unpacked = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*${object}(?![\\w.[])`, "g");
  return [
    ...[...source.matchAll(direct)].map((m) => m[1] ?? m[2]),
    ...[...source.matchAll(unpacked)].flatMap((m) =>
      [...m[1].matchAll(/(?:^|,)\s*([A-Z][A-Z0-9_]*)/g)].map((n) => n[1]),
    ),
  ];
}

/** The files a source loads when it runs, among the given ones: "./x" or "../y/x.js" -> file. */
function loadedBy(file, src, files) {
  const found = [];
  const re =
    /(?:\b(?:import|export)\s+(?!type\b)[^;"']*?\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g;
  for (const [, path] of src.matchAll(re)) {
    const target = join(dirname(file), path).replace(/\.[jt]s$/, "");
    if (files.has(`${target}.ts`)) found.push(`${target}.ts`);
  }
  return found;
}

const ENV_CONFIG = "convex/convex.config.ts";
/** Set by Convex on every deployment. An app cannot declare them. */
const PLATFORM_ENV = new Set(["CONVEX_CLOUD_URL", "CONVEX_SITE_URL"]);

/**
 * Convex's Node runtime gives process.env a new object on every call, and the typed object keeps
 * the first one, so a changed variable would not reach it. No file a Node file loads may read it.
 */
function nodeEnvProblems(files) {
  const problems = [];
  for (const [entry, src] of files) {
    if (!/^\s*["']use node["']/.test(src)) continue;
    const seen = new Set([entry]);
    for (const file of seen) {
      const text = files.get(file);
      if (TYPED_ENV.test(text)) {
        const who =
          file === entry
            ? `${file} runs in Node and imports env`
            : `${file} imports env and ${entry}, which runs in Node, loads it`;
        problems.push(`${who}; read process.env there instead`);
      }
      for (const next of loadedBy(file, text, files)) seen.add(next);
    }
  }
  return problems;
}

/**
 * The backend's env vars are declared in convex/convex.config.ts: exactly the ones convex/ reads,
 * each an optional string, so a new clone deploys with none of them set and no value already set
 * can refuse a deploy. `sources` is [file, text] pairs.
 */
export function declaredEnvProblems(config, sources) {
  const block = config.match(/\benv:\s*\{\n([\s\S]*?)\n\s*\},?\n/)?.[1];
  if (block === undefined) return [`${ENV_CONFIG} has no env block`];
  const problems = nodeEnvProblems(new Map(sources));
  const declared = new Set();
  const read = new Set();
  const wrong = [];
  for (const line of block.split("\n").map((l) => l.trim())) {
    if (line === "" || line.startsWith("//")) continue;
    const name = line.match(/^([A-Z][A-Z0-9_]*):/)?.[1];
    if (name) declared.add(name);
    if (!/^[A-Z][A-Z0-9_]*: v\.optional\(v\.string\(\)\),$/.test(line))
      wrong.push(`${ENV_CONFIG} declares "${line}", not NAME: v.optional(v.string()),`);
  }
  for (const [file, src] of sources) {
    if (!file.startsWith("convex/") || file === ENV_CONFIG) continue;
    if (TYPED_ENV.test(src) && /\benv\s+as\b/.test(src))
      problems.push(`${file} imports env under another name, which hides its reads`);
    // `process.env.NAME = "1"` sets a switch for a library. It is not a read.
    for (const name of jsEnvReads(src.replace(/\benv\.[A-Z][A-Z0-9_]*\s*=(?!=)/g, ""))) {
      if (PLATFORM_ENV.has(name) || read.has(name)) continue;
      read.add(name);
      if (!declared.has(name))
        problems.push(`${file} reads ${name}, which ${ENV_CONFIG} does not declare`);
    }
  }
  for (const name of declared)
    if (!read.has(name))
      wrong.push(`${ENV_CONFIG} declares ${name}, but nothing in convex/ reads it`);
  return [...problems, ...wrong];
}

/** Env names a source reads: JS reads plus shell expansions (scripts set the latter). */
export function envNamesReadIn(source) {
  const names = new Set(jsEnvReads(source));
  for (const m of source.matchAll(/\$\{?([A-Z][A-Z0-9_]*)(?::[?-][^}]*)?\}?/g)) {
    names.add(m[1]);
  }
  return names;
}

function entireEvidence() {
  if (!existsSync(".entire/settings.json")) return false;
  const settings = JSON.parse(readFileSync(".entire/settings.json", "utf8"));
  return settings.enabled === true;
}

function check() {
  const files = trackedFiles();
  const shipped = files.filter(isShipped);
  if (shipped.length < 5) {
    console.error(`FAIL: only ${shipped.length} shipped files found.`);
    return 1;
  }
  const sources = shipped.map((f) => [f, readFileSync(f, "utf8")]);
  let bad = 0;

  const stackIds = partnerIds(readFileSync("hackathon.md", "utf8"));
  const used = usedPartners(readFileSync("docs/facts.json", "utf8"));
  const rows = partnerRows(partnersSection(readFileSync("README.md", "utf8")));
  console.log(`partners shipped code uses (docs/facts.json): ${used.join(", ")}`);
  for (const problem of claimProblems(used, stackIds, rows, readLineOf)) {
    console.error(`FAIL: ${problem}`);
    bad++;
  }
  const config = readFileSync("convex/convex.config.ts", "utf8");
  const deps = convexComponentDeps(readFileSync("package.json", "utf8"));
  console.log(`Convex components installed: ${installedComponents(config).join(", ")}`);
  for (const problem of [
    ...componentProblems(config, deps, rows),
    ...vectorProblems(sources, readFileSync("README.md", "utf8")),
  ]) {
    console.error(`FAIL: ${problem}`);
    bad++;
  }
  for (const id of stackIds) {
    const rule = PARTNER_EVIDENCE[id];
    if (!rule) {
      console.error(`FAIL: partner "${id}" has no evidence rule in scripts/check-claims.mjs`);
      bad++;
      continue;
    }
    const hit =
      rule === "entire"
        ? entireEvidence() && ".entire/settings.json"
        : sources.find(([, src]) => rule.some((re) => re.test(src)))?.[0];
    if (!hit) {
      console.error(`FAIL: partner "${id}" is claimed but nothing in shipped code uses it`);
      bad++;
    } else {
      console.log(`partner ${id}: ${hit}`);
    }
  }

  const listed = envNamesInExample(readFileSync(".env.example", "utf8"));
  const read = new Set();
  for (const [, src] of sources) for (const n of envNamesReadIn(src)) read.add(n);
  for (const name of listed) {
    if (!read.has(name) && !TOOL_READ[name]) {
      console.error(`FAIL: .env.example lists ${name}, but no shipped code reads it`);
      bad++;
    }
  }
  for (const [f, src] of sources) {
    if (!/\.(ts|tsx|mjs|js)$/.test(f)) continue;
    for (const name of jsEnvReads(src)) {
      if (!listed.includes(name) && !STANDARD.has(name)) {
        console.error(`FAIL: ${f} reads ${name}, which .env.example does not list`);
        bad++;
      }
    }
  }

  for (const problem of declaredEnvProblems(config, sources)) {
    console.error(`FAIL: ${problem}`);
    bad++;
  }

  const about = aboutFileArg(process.argv.slice(2));
  let aboutText;
  if (about === undefined) {
    console.log(
      "About text: NOT CHECKED, no --about-file given (CI passes the repository's About text).",
    );
  } else if (about.error) {
    console.error(`FAIL: ${about.error}`);
    bad++;
  } else if (!existsSync(about.path)) {
    console.error(
      `FAIL: --about-file ${about.path} does not exist, so the About text was not read`,
    );
    bad++;
  } else {
    aboutText = readFileSync(about.path, "utf8");
    console.log(`About text: checked, ${aboutText.trim().length} characters from ${about.path}`);
  }
  const surfaces = [
    ...files.filter(isSurface).map((f) => [f, readFileSync(f, "utf8")]),
    ...metaSurfaces(readFileSync("package.json", "utf8"), aboutText),
  ];
  const evidence = sources.filter(([f]) => isEvidenceSource(f));
  const vendors = vendorProblems(surfaces, evidence);
  const groups = new Map();
  for (const { file, line, name, how } of vendors.found) {
    const key = `${name} in ${file}|${how}`;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  for (const [key, lines] of groups) {
    const [where, how] = key.split("|");
    console.log(`vendor ${where}:${lines.join(",")}: ${how}`);
  }
  for (const p of vendors.problems) {
    console.error(`FAIL: ${p}`);
    bad++;
  }
  // SECURITY.md is not a vendor surface, but it describes the clerk too.
  const envSurfaces = [...surfaces, ["SECURITY.md", readFileSync("SECURITY.md", "utf8")]];
  for (const p of workosEnvProblems(envSurfaces)) {
    console.error(`FAIL: ${p}`);
    bad++;
  }

  const privacy = privacyProblems(
    readFileSync(PRIVACY_PAGE, "utf8"),
    JSON.parse(readFileSync(PRIVACY_EVIDENCE, "utf8")),
    new Map(files.filter(isText).map((f) => [f, readFileSync(f, "utf8")])),
  );
  for (const p of privacy.problems) {
    console.error(`FAIL: ${PRIVACY_PAGE}: ${p}`);
    bad++;
  }

  for (const p of reportProblems(REPORT_PAGES.map((f) => [f, readFileSync(f, "utf8")]))) {
    console.error(`FAIL: ${p}`);
    bad++;
  }

  for (const p of logProblems(readFileSync("hackathon.md", "utf8"))) {
    console.error(`FAIL: ${p}`);
    bad++;
  }

  if (bad > 0) {
    console.error(`check-claims: ${bad} problem(s).`);
    return 1;
  }
  console.log(
    `check-claims: clean, ${shipped.length} shipped files, ${listed.length} env names,` +
      ` ${vendors.found.length} vendor mentions on ${surfaces.length} surfaces,` +
      ` ${privacy.lines} privacy sentences with their evidence.`,
  );
  return 0;
}

/**
 * Most characters hackathon.md may hold. Build Break's reader takes the first 12,000 of the file
 * (waynesutton/buildbreak, convex/aiScanner.ts, read 2026-12-21), so a longer log is cut off
 * partway and its newest sessions are never read.
 */
export const LOG_LIMIT = 11_500;

export function logProblems(text) {
  return text.length > LOG_LIMIT
    ? [
        `hackathon.md has ${text.length} characters, over ${LOG_LIMIT}: ` +
          "shorten its entries and move the detail to docs/BUILD-LOG.md",
      ]
    : [];
}

const REPORT_FORM = "https://github.com/StephenSook/sorry-wave/security/advisories/new";
const REPORT_PAGES = ["SECURITY.md", "src/routes/pages/SupportPage.tsx"];

/** `pages` are [file, text] pairs: the places that say how to report a security problem. */
function reportProblems(pages) {
  const problems = [];
  for (const [file, text] of pages) {
    if (!text.includes(REPORT_FORM)) problems.push(`${file} does not link ${REPORT_FORM}`);
    if (/open an? (?:\S+ )?issue that says only\s+["&]\S*security/i.test(text))
      problems.push(`${file} asks for a security problem in a public issue`);
  }
  return problems;
}

function selftest() {
  let ok = 0;
  const expect = (label, got, want) => {
    const pass = JSON.stringify(got) === JSON.stringify(want);
    console.log(`selftest ${pass ? "ok" : "FAILED"}: ${label}`);
    if (!pass) ok = 1;
  };
  expect("partner line parses", partnerIds("- **Partner stack:** convex, WorkOS , sentry\n"), [
    "convex",
    "workos",
    "sentry",
  ]);
  expect("env example parses", envNamesInExample("# c\nA_B=\nlower=1\nC=2\n"), ["A_B", "C"]);
  expect(
    "env reads found",
    [...envNamesReadIn('process.env.FOO; import.meta.env.VITE_X; echo "${BAR:?x}" $BAZ')].sort(),
    ["BAR", "BAZ", "FOO", "VITE_X"],
  );
  expect(
    "a Convex app's env binding is a read",
    jsEnvReads("app.use(c, { env: { K: app.env.FIRECRAWL_API_KEY } }); myapp.env.NOT_IT"),
    ["FIRECRAWL_API_KEY"],
  );
  expect(
    "a page with the private report form passes",
    reportProblems([["a.md", `Use ${REPORT_FORM}. Do not open an issue.`]]),
    [],
  );
  expect(
    "a page without the form, or asking for a public security issue, fails",
    reportProblems([
      ["a.md", 'Please open a GitHub issue that says only "security report".'],
      ["b.tsx", `${REPORT_FORM} open an issue that says only &quot;security report&quot;`],
    ]).map((p) => p.split(" ").slice(0, 3).join(" ")),
    ["a.md does not", "a.md asks for", "b.tsx asks for"],
  );
  expect(
    "the Firecrawl Convex component counts",
    PARTNER_EVIDENCE.firecrawl.some((re) => re.test('from "@firecrawl/firecrawl-convex"')),
    true,
  );
  expect(
    "reads through Convex's typed env object count, only where the file imports it",
    [
      jsEnvReads('import { env, query } from "./_generated/server";\nenv.SW_A; my.env.NO; envs.NO'),
      jsEnvReads("const env = { ...base };\ndelete env.NOT_A_READ;"),
    ],
    [["SW_A"], []],
  );
  const envConfig = (body) => `const app = defineApp({\n  env: {\n${body}  },\n});\n`;
  const envReader = (body) => [
    ["convex/a.ts", `import { env } from "./_generated/server";\n${body}`],
    ["src/b.ts", "import.meta.env.VITE_ONLY_IN_THE_BROWSER"],
  ];
  expect(
    "declared env vars that match the backend's reads pass",
    declaredEnvProblems(
      envConfig("    // A note.\n    SW_A: v.optional(v.string()),\n"),
      envReader('env.SW_A; env.CONVEX_SITE_URL; process.env.TOOL_SWITCH = "1";'),
    ),
    [],
  );
  expect(
    "a read that is not declared, a declared name nothing reads, and a required one all fail",
    declaredEnvProblems(
      envConfig("    SW_A: v.string(),\n    SW_UNUSED: v.optional(v.string()),\n"),
      envReader("env.SW_A; process.env.SW_MISSED"),
    ),
    [
      "convex/a.ts reads SW_MISSED, which convex/convex.config.ts does not declare",
      'convex/convex.config.ts declares "SW_A: v.string(),", not NAME: v.optional(v.string()),',
      "convex/convex.config.ts declares SW_UNUSED, but nothing in convex/ reads it",
    ],
  );
  expect(
    "a Node file that reads the typed env object fails, and one that reads process.env passes",
    [
      '"use node";\nimport { action, env } from "./_generated/server";\nenv.SW_A;',
      '"use node";\nimport { action } from "./_generated/server";\nprocess.env.SW_A;',
    ].map(
      (src) =>
        declaredEnvProblems(envConfig("    SW_A: v.optional(v.string()),\n"), [
          ["convex/n.ts", src],
        ]).length,
    ),
    [1, 0],
  );
  expect(
    "a Node file that reaches the typed env object through a file it imports fails",
    declaredEnvProblems(envConfig("    SW_A: v.optional(v.string()),\n"), [
      ["convex/n.ts", '"use node";\nimport type { T } from "./typed";\nimport { b } from "./b";'],
      ["convex/b.ts", 'export { c } from "./deep/c.js";'],
      ["convex/deep/c.ts", 'import { env } from "../_generated/server.js";\nenv.SW_A;'],
      ["convex/typed.ts", 'import { env } from "./_generated/server";\nenv.SW_A;'],
    ]),
    [
      "convex/deep/c.ts imports env and convex/n.ts, which runs in Node, loads it; read process.env there instead",
    ],
  );
  expect(
    "destructured reads count, and env under another name fails",
    [
      jsEnvReads("const { SW_A, SW_B: b = 1 } = process.env;"),
      declaredEnvProblems(envConfig("    SW_A: v.optional(v.string()),\n"), [
        [
          "convex/a.ts",
          'import { env as e } from "./_generated/server";\nprocess.env.SW_A; e.SW_B;',
        ],
      ]),
    ],
    [["SW_A", "SW_B"], ["convex/a.ts imports env under another name, which hides its reads"]],
  );
  expect(
    "a declaration that is not a plain optional string, or is not one line, fails",
    declaredEnvProblems(
      envConfig(
        '    SW_A: v.optional(v.literal("1")),\n    ...{ SW_REQUIRED: v.string() },\n    // A note.\n',
      ),
      envReader("env.SW_A"),
    ),
    [
      'convex/convex.config.ts declares "SW_A: v.optional(v.literal("1")),", not NAME: v.optional(v.string()),',
      'convex/convex.config.ts declares "...{ SW_REQUIRED: v.string() },", not NAME: v.optional(v.string()),',
    ],
  );
  expect(
    "a config with no env block fails",
    declaredEnvProblems("const app = defineApp({});", envReader("env.SW_A")).length,
    1,
  );
  expect(
    "bracket env reads found",
    jsEnvReads(`process.env["APP_REGION"]; import.meta.env['VITE_Y']; process.env.Z`),
    ["APP_REGION", "VITE_Y", "Z"],
  );
  const envOk = [
    "README.md",
    "SECURITY.md",
    "hackathon.md",
    "docs/BUILD-LOG.md",
    "docs/data-flow.md",
    "src/routes/pages/ProofPage.tsx",
    PRIVACY_PAGE,
  ].map((f) => [f, "It runs in the WorkOS staging\n(test) environment."]);
  expect("every clerk surface names the WorkOS environment", workosEnvProblems(envOk), []);
  expect(
    "a clerk surface that does not name it fails",
    workosEnvProblems(envOk.map(([f, t]) => [f, f === "README.md" ? "WorkOS" : t])).length,
    1,
  );
  expect(
    "production WorkOS fails, in either order",
    workosEnvProblems([...envOk, ["docs/x.md", "on production\nWorkOS and WorkOS's prod keys"]])
      .length,
    1,
  );
  expect("a test file is not shipped", isShipped("src/example.test.ts"), false);
  expect("test setup is not shipped", isShipped("convex/test.setup.ts"), false);
  expect("app source is shipped", isShipped("convex/speech.ts"), true);
  let emptyThrows = false;
  try {
    partnerIds("- **Partner stack:**\n");
  } catch {
    emptyThrows = true;
  }
  expect("an empty partner list fails", emptyThrows, true);
  expect("workos import counts", PARTNER_EVIDENCE.workos[0].test('from "@workos-inc/node"'), true);
  expect(
    "unrelated import does not count",
    PARTNER_EVIDENCE.sentry[0].test('from "convex/react"'),
    false,
  );
  expect("README is a surface", isSurface("README.md"), true);
  expect("a docs page is a surface", isSurface("docs/FREEZE.md"), true);
  expect("a route component is a surface", isSurface("src/routes/pages/AboutPage.tsx"), true);
  expect("a component test is not a surface", isSurface("src/App.test.tsx"), false);
  expect("the deploy script is evidence", isEvidenceSource("scripts/deploy.sh"), true);
  expect("a guard is not evidence", isEvidenceSource("scripts/check-claims.mjs"), false);
  expect("a test is not evidence", isEvidenceSource("convex/health.test.ts"), false);
  expect("the package description is a surface", metaSurfaces('{"description":"On Mastra"}'), [
    [PACKAGE_DESCRIPTION, "On Mastra"],
  ]);
  expect("a missing package description is an empty surface", metaSurfaces("{}"), [
    [PACKAGE_DESCRIPTION, ""],
  ]);
  expect("the About text is a surface when it was read", metaSurfaces("{}", "On Apify\n"), [
    [PACKAGE_DESCRIPTION, ""],
    [ABOUT_TEXT, "On Apify\n"],
  ]);
  expect("an empty About text is still a surface", metaSurfaces("{}", "").length, 2);
  expect("no --about-file flag means not read", aboutFileArg(["--selftest"]), undefined);
  expect("--about-file takes a path", aboutFileArg(["--about-file", "/tmp/a.txt"]), {
    path: "/tmp/a.txt",
  });
  expect(
    "--about-file with no path is an error",
    "error" in (aboutFileArg(["--about-file"]) ?? {}),
    true,
  );
  expect(
    "--about-file followed by a flag is an error",
    "error" in (aboutFileArg(["--about-file", "--selftest"]) ?? {}),
    true,
  );
  const facts = JSON.stringify([
    { name: "Convex files", value: 3, tag: "MEASURED", source: "x partnerUses" },
    { name: "WorkOS files", value: 1, tag: "MEASURED", source: "x partnerUses" },
    { name: "Sentry files", value: 0, tag: "MEASURED", source: "x partnerUses" },
    { name: "Corner files", value: 4, tag: "MEASURED", source: "seed" },
  ]);
  expect("used partners are the counts above 0", usedPartners(facts), ["Convex", "WorkOS"]);
  let noCounts = false;
  try {
    usedPartners("[]");
  } catch {
    noCounts = true;
  }
  expect("facts with no partner counts fail", noCounts, true);
  const section = partnersSection(
    "# X\n\n## Partners used\n\n| Partner | Call | Where | Does |\n|---|---|---|---|\n" +
      "| Convex | `useQuery(api.a)` | `src/a.tsx:2` | live counts |\n" +
      "| WorkOS | `workos.apiKeys` | `convex/b.ts:1` | checks the key |\n\n## License\n\n| Sentry | `x` | `y.ts:1` | z |\n",
  );
  const rows = partnerRows(section);
  expect(
    "table rows parse, and only inside the section",
    rows.map((r) => `${r.partner} ${r.file}:${r.line}`),
    ["Convex src/a.tsx:2", "WorkOS convex/b.ts:1"],
  );
  const lines = {
    "src/a.tsx": ["x", "const p = useQuery(api.a);"],
    "convex/b.ts": ["await workos.apiKeys.createValidation()"],
  };
  const readLine = (file, n) => lines[file]?.[n - 1];
  expect(
    "claimed and cited partners pass",
    claimProblems(["Convex", "WorkOS"], ["convex", "workos"], rows, readLine),
    [],
  );
  expect(
    "a used partner missing from the Partner stack fails",
    claimProblems(["Convex", "WorkOS"], ["convex"], rows, readLine).length,
    1,
  );
  expect(
    "a used partner with no table row fails",
    claimProblems(
      ["Convex", "WorkOS", "AssemblyAI"],
      ["convex", "workos", "assemblyai"],
      rows,
      readLine,
    ).length,
    1,
  );
  expect(
    "a row whose line no longer holds the call fails",
    claimProblems(["Convex"], ["convex"], rows, (f, n) =>
      f === "src/a.tsx" ? "moved" : readLine(f, n),
    ).length,
    1,
  );
  expect(
    "a row citing a missing line fails",
    claimProblems([], [], [{ partner: "Convex", call: "a", file: "src/a.tsx", line: 9 }], readLine)
      .length,
    1,
  );
  const config =
    'import a from "@convex-dev/a/convex.config";\nimport p from "@x/p/convex.config";\n' +
    'const app = defineApp();\napp.use(a, { httpPrefix: "/" });\n// app.use(skip)\napp.use(p);\n';
  const cfgRows = [
    {
      partner: "Convex",
      call: 'app.use(a, { httpPrefix: "/" })',
      file: "convex/convex.config.ts",
      line: 4,
    },
    { partner: "X", call: "app.use(p)", file: "convex/convex.config.ts", line: 6 },
  ];
  expect("installed components are read from app.use lines", installedComponents(config), [
    "a",
    "p",
  ]);
  expect(
    "only @convex-dev dependencies are components to check",
    convexComponentDeps('{"dependencies":{"@convex-dev/a":"1.0.0","convex":"1.0.0"}}'),
    ["@convex-dev/a"],
  );
  expect(
    "installed and cited components pass",
    componentProblems(config, ["@convex-dev/a"], cfgRows),
    [],
  );
  expect(
    "an installed component with no README row fails",
    componentProblems(config, [], cfgRows.slice(0, 1)).length,
    1,
  );
  expect(
    "a row citing another file does not count for a component",
    componentProblems(config, [], [cfgRows[0], { ...cfgRows[1], file: "convex/other.ts" }]).length,
    1,
  );
  expect(
    "a @convex-dev dependency convex.config.ts does not install fails",
    componentProblems(config, ["@convex-dev/a", "@convex-dev/b"], cfgRows).length,
    1,
  );
  const commented = config.replace("app.use(p);", "// app.use(p);");
  expect("a commented-out install is not an install", installedComponents(commented), ["a"]);
  expect(
    "a dependency imported but only installed in a comment fails",
    componentProblems(commented.replace("@x/p/", "@convex-dev/p/"), ["@convex-dev/p"], cfgRows)
      .length,
    1,
  );
  const blocked = config.replace("app.use(p);", "/*\napp.use(p);\n*/");
  expect("an install inside a block comment is not an install", installedComponents(blocked), [
    "a",
  ]);
  expect(
    "a row citing another line than the install fails",
    componentProblems(config, [], [cfgRows[0], { ...cfgRows[1], line: 5 }]).length,
    1,
  );
  expect(
    "a row for another component with the same prefix does not count",
    componentProblems(config, [], [cfgRows[0], { ...cfgRows[1], call: "app.use(pp)" }]).length,
    1,
  );
  const plain = [["convex/a.ts", "export const x = 1;"]];
  const vector = [["convex/schema.ts", 'defineTable({}).vectorIndex("by_e", {})']];
  expect(
    "no vector use and the README says so passes",
    vectorProblems(plain, `x ${NO_VECTOR}.`),
    [],
  );
  expect("no vector use and the README is silent fails", vectorProblems(plain, "x").length, 1);
  expect(
    "vector use and the README says it is not used fails",
    vectorProblems(vector, NO_VECTOR).length,
    1,
  );
  expect("vector use and a README that does not deny it passes", vectorProblems(vector, "x"), []);
  expect(
    "a vector search call counts as use",
    vectorProblems([["convex/a.ts", 'await ctx.vectorSearch("t", "i", {})']], NO_VECTOR).length,
    1,
  );
  expect(
    "a vector index by bracket access counts as use",
    vectorProblems([["convex/a.ts", 'defineTable({})["vectorIndex"]("a", {})']], NO_VECTOR).length,
    1,
  );
  expect(
    "a vector search by bracket access counts as use",
    vectorProblems([["convex/a.ts", "await ctx['vectorSearch']('t', 'i', {})"]], NO_VECTOR).length,
    1,
  );
  expect("a log at the limit passes", logProblems("a".repeat(LOG_LIMIT)), []);
  expect("a log one character over fails", logProblems("a".repeat(LOG_LIMIT + 1)).length, 1);
  return ok | vendorSelftest() | privacySelftest();
}

/** The base surfaces for the vendor selftest: every name is either invoked or excepted. */
const VENDOR_SURFACES = {
  "README.md": "Built on Convex.\n\n- Treg: not used here.\n",
  "hackathon.md": "sentry watches errors.\n",
  "docs/a.md": "Plain words.\n",
  "src/App.tsx": "export const t = <p>Hello</p>;\n",
};
const VENDOR_EVIDENCE = [
  [
    "src/main.tsx",
    'import { ConvexProvider } from "convex/react";\nimport * as S from "@sentry/react";',
  ],
];
const VENDOR_EXCEPTIONS_FIXTURE = [
  {
    file: "README.md",
    name: "Treg",
    phrase: "- Treg: not used here.",
    reason: "says it is unused",
  },
];

/** Planted cases for the vendor rule; each failing case must fail for its own reason. */
function vendorSelftest() {
  const cases = [
    ["the good set passes", {}, null],
    [
      "a surface naming a vendor with no evidence fails",
      { surfaces: { "docs/a.md": "We call mastra for agents.\n" } },
      /names Mastra, but no shipped code invokes it/,
    ],
    [
      "a two-word vendor split across lines fails without evidence",
      { surfaces: { "docs/a.md": "Pins on Google\nMaps.\n" } },
      /names Google Maps, but no shipped code invokes it/,
    ],
    [
      "an exception whose phrase is absent fails",
      { surfaces: { "README.md": "Built on Convex.\n" } },
      /phrase "- Treg: not used here\." is not in README\.md/,
    ],
    [
      "an exception covers only its own phrase",
      {
        surfaces: {
          "README.md": "Built on Convex.\n\n- Treg: not used here.\n\nTreg finds leads.\n",
        },
      },
      /README\.md:5 names Treg, but no shipped code invokes it/,
    ],
    [
      "an exception whose phrase does not name its vendor fails",
      { exceptions: [{ ...VENDOR_EXCEPTIONS_FIXTURE[0], phrase: "not used here." }] },
      /its phrase does not name Treg/,
    ],
    ["an empty surface set fails the floor", { empty: true }, /0 surface files scanned/],
    [
      "a surface set with no vendor name fails the floor",
      {
        surfaces: { "README.md": "Plain.\n", "hackathon.md": "Plain.\n" },
        exceptions: [],
      },
      /no vendor name found on any surface/,
    ],
    [
      "a name inside a longer word does not match",
      {
        surfaces: { "docs/a.md": "Mastracraft was entirely made up; so were Grokking and GPTs.\n" },
      },
      null,
    ],
  ];
  let failed = 0;
  for (const [label, over, wantProblem] of cases) {
    const surfaces = over.empty
      ? []
      : Object.entries({ ...VENDOR_SURFACES, ...(over.surfaces ?? {}) });
    const { problems } = vendorProblems(
      surfaces,
      VENDOR_EVIDENCE,
      over.exceptions ?? VENDOR_EXCEPTIONS_FIXTURE,
    );
    const pass =
      wantProblem === null
        ? problems.length === 0
        : problems.length > 0 && problems.some((p) => wantProblem.test(p));
    console.log(`selftest ${pass ? "ok" : "FAILED"}: ${label}`);
    if (!pass) {
      failed = 1;
      console.error(`  problems: ${problems.join("; ") || "none"}`);
    }
  }
  return failed;
}

/** Each way a privacy sentence can lose its evidence, and the one clean page. */
function privacySelftest() {
  const many = Array.from({ length: 30 }, (_, i) => `Sentence ${i}.`);
  const page = (lines) =>
    `const S = [{ lines: [${lines.map((l) => JSON.stringify(l)).join(",")}] }];`;
  const proof = (over = {}) =>
    many.map((line, i) => ({
      line,
      proof: [{ file: "convex/a.ts", has: "kept for 24 h" }],
      ...over[i],
    }));
  const files = new Map([
    ["convex/a.ts", "// kept for\nkept for\n  24 h"],
    ["convex/b.ts", "export const b = 1;"],
    ["convex/b.test.ts", "document.cookie"],
    ["convex/c.ts", "// deleted after a day\n/*\n * never sold\n */\nexport const c = 1;"],
    ["convex/e.xml", "<a>\n  <b /> <!-- no location -->\n</a>"],
    ["docs/d.md", "kept for 24 h"],
    [PRIVACY_PAGE, "We never sell it."],
  ]);
  const absent = (pattern, minFiles = 2) => ({
    proof: [{ absent: pattern, in: ["convex"], minFiles }],
  });
  const cases = [
    ["every privacy sentence has evidence", page(many), proof(), null],
    [
      "a new privacy sentence fails",
      page([...many, "We never keep anything."]),
      proof(),
      /no proof/,
    ],
    [
      "an entry with no sentence fails",
      page(many.slice(0, 30)),
      [...proof(), { line: "Gone.", proof: [] }],
      /not on the page/,
    ],
    [
      "a reworded sentence fails",
      page(many),
      proof({ 3: { line: "Sentence three." } }),
      /no proof/,
    ],
    [
      "a cited text the code lost fails",
      page(many),
      proof({ 0: { proof: [{ file: "convex/a.ts", has: "kept for 48 h" }] } }),
      /no longer has/,
    ],
    [
      "a cited file that is gone fails",
      page(many),
      proof({ 0: { proof: [{ file: "convex/z.ts", has: "x" }] } }),
      /not a tracked file/,
    ],
    [
      "an empty citation fails",
      page(many),
      proof({ 0: { proof: [{ file: "convex/a.ts", has: " " }] } }),
      /empty text/,
    ],
    [
      "a pattern that is absent passes, tests aside",
      page(many),
      proof({ 0: absent("document\\.cookie") }),
      null,
    ],
    ["a pattern the code has fails", page(many), proof({ 0: absent("export const b") }), /has \//],
    [
      "a walk of too few files fails",
      page(many),
      proof({ 0: absent("document\\.cookie", 9) }),
      /read 4 files/,
    ],
    [
      "a path with no file fails, even when another path has enough",
      page(many),
      proof({ 0: { proof: [{ absent: "zzz", in: ["convex", "ios"], minFiles: 2 }] } }),
      /no file under ios/,
    ],
    [
      "a line comment is no proof",
      page(many),
      proof({ 0: { proof: [{ file: "convex/c.ts", has: "deleted after a day" }] } }),
      /no longer has/,
    ],
    [
      "a block comment is no proof",
      page(many),
      proof({ 0: { proof: [{ file: "convex/c.ts", has: "never sold" }] } }),
      /no longer has/,
    ],
    [
      "an XML comment is no proof",
      page(many),
      proof({ 0: { proof: [{ file: "convex/e.xml", has: "no location" }] } }),
      /no longer has/,
    ],
    [
      "the page is no proof of itself",
      page(many),
      proof({ 0: { proof: [{ file: PRIVACY_PAGE, has: "We never sell it." }] } }),
      /not code/,
    ],
    [
      "a reading from a day to come fails",
      page(many),
      proof({
        0: {
          proof: [
            { file: "convex/a.ts", has: "24 h" },
            { measured: "m", read: "2999-01-01" },
          ],
        },
      }),
      /no day/,
    ],
    [
      "a document is no proof",
      page(many),
      proof({ 0: { proof: [{ file: "docs/d.md", has: "kept for 24 h" }] } }),
      /not code/,
    ],
    [
      "a test is no proof",
      page(many),
      proof({ 0: { proof: [{ file: "convex/b.test.ts", has: "document.cookie" }] } }),
      /not code/,
    ],
    [
      "a proof with no text fails beside a reading",
      page(many),
      proof({ 0: { proof: [{ has: null }, { measured: "m", read: "2026-12-20" }] } }),
      /unknown kind/,
    ],
    [
      "a day that does not exist fails",
      page(many),
      proof({
        0: {
          proof: [
            { file: "convex/a.ts", has: "24 h" },
            { measured: "m", read: "2026-02-31" },
          ],
        },
      }),
      /no day/,
    ],
    ["a sentence said twice fails", page([...many, many[0]]), proof(), /one sentence twice/],
    [
      "a fact outside the code passes when its entry says why",
      page(many),
      proof({ 0: { outside: "a setting", proof: [{ measured: "m", read: "2026-12-20" }] } }),
      null,
    ],
    [
      "a company's words alone fail",
      page(many),
      proof({ 0: { proof: [{ says: "https://x", read: "2026-12-20", quote: "q" }] } }),
      /rests on no code/,
    ],
    [
      "a reading with no day fails",
      page(many),
      proof({ 0: { proof: [{ file: "convex/a.ts", has: "24 h" }, { measured: "m" }] } }),
      /no day/,
    ],
    [
      "a sentence built from parts fails",
      "const S = [{ lines: [`a ${b}`] }];",
      proof(),
      /not a plain string/,
    ],
    ["a page that reads as empty fails", "export {};", proof(), /0 sentences read/],
  ];
  let failed = 0;
  for (const [label, source, evidence, want] of cases) {
    const { problems } = privacyProblems(source, evidence, files);
    const pass = want === null ? problems.length === 0 : problems.some((p) => want.test(p));
    console.log(`selftest ${pass ? "ok" : "FAILED"}: ${label}`);
    if (!pass) {
      failed = 1;
      console.error(`  problems: ${problems.join("; ") || "none"}`);
    }
  }
  const read = privacyLines(page(many)).lines.length;
  console.log(`selftest ${read === 30 ? "ok" : "FAILED"}: 30 sentences are read from the page`);
  return failed | (read === 30 ? 0 : 1);
}

/** Text files evidence may cite. The rest (images, models, fonts) are never read. */
function isText(f) {
  return (
    /\.(?:[cm]?[jt]sx?|swift|kts?|xml|plist|xcprivacy|md|html|json)$/.test(f) &&
    !f.startsWith("data/")
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runCheck("check-claims", process.argv.includes("--selftest") ? selftest : check);
}

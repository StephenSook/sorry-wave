// Wired-or-cut guard.
// 1. Every partner id in the "Partner stack" line of hackathon.md must have
//    evidence in shipped code (an import or a host call), per the table below.
// 2. Every variable name in .env.example must be read somewhere, and every
//    variable the code reads must be listed in .env.example (or be a standard
//    name set by a tool).
// Usage: node scripts/check-claims.mjs [--selftest]
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Evidence each partner id needs. A regex is matched against shipped source. */
const PARTNER_EVIDENCE = {
  convex: [/from\s+["']convex\//],
  sentry: [/from\s+["']@sentry\//],
  workos: [/from\s+["']@workos-inc\/node["']/],
  assemblyai: [/from\s+["']assemblyai(\/[a-z]+)?["']/, /streaming\.assemblyai\.com/],
  entire: "entire",
};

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
]);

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

export function envNamesInExample(text) {
  return text
    .split("\n")
    .map((l) => l.match(/^([A-Z][A-Z0-9_]*)=/))
    .filter(Boolean)
    .map((m) => m[1]);
}

/** Env names a JS or TS source reads, by dot or by quoted bracket. */
export function jsEnvReads(source) {
  const names = [];
  const re =
    /(?:process\.env|import\.meta\.env)(?:\.([A-Z][A-Z0-9_]*)|\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\])/g;
  for (const m of source.matchAll(re)) names.push(m[1] ?? m[2]);
  return names;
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

  for (const id of partnerIds(readFileSync("hackathon.md", "utf8"))) {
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

  if (bad > 0) {
    console.error(`check-claims: ${bad} problem(s).`);
    return 1;
  }
  console.log(`check-claims: clean, ${shipped.length} shipped files, ${listed.length} env names.`);
  return 0;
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
    "bracket env reads found",
    jsEnvReads(`process.env["APP_REGION"]; import.meta.env['VITE_Y']; process.env.Z`),
    ["APP_REGION", "VITE_Y", "Z"],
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
  return ok;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = process.argv.includes("--selftest") ? selftest() : check();
}

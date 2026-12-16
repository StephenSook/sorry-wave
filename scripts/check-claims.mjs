// Wired-or-cut guard.
// 1. Every partner id in the "Partner stack" line of hackathon.md must have
//    evidence in shipped code (an import or a host call), per the table below.
// 2. Every variable name in .env.example must be read somewhere, and every
//    variable the code reads must be listed in .env.example (or be a standard
//    name set by a tool).
// Usage: node scripts/check-claims.mjs [--selftest]
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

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

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => f && existsSync(f));
}

export function partnerIds(hackathonMd) {
  const line = hackathonMd.split("\n").find((l) => l.includes("**Partner stack:**"));
  if (!line) throw new Error("hackathon.md has no Partner stack line");
  return line
    .split("**Partner stack:**")[1]
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function envNamesInExample(text) {
  return text
    .split("\n")
    .map((l) => l.match(/^([A-Z][A-Z0-9_]*)=/))
    .filter(Boolean)
    .map((m) => m[1]);
}

export function envNamesReadIn(source) {
  const names = new Set();
  for (const m of source.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)/g)) {
    names.add(m[1]);
  }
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
  const shipped = files.filter(
    (f) =>
      SHIPPED.test(f) && !f.startsWith("scripts/check-") && !f.startsWith("convex/_generated/"),
  );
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
    for (const m of src.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)/g)) {
      if (!listed.includes(m[1]) && !STANDARD.has(m[1])) {
        console.error(`FAIL: ${f} reads ${m[1]}, which .env.example does not list`);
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
  expect("workos import counts", PARTNER_EVIDENCE.workos[0].test('from "@workos-inc/node"'), true);
  expect(
    "unrelated import does not count",
    PARTNER_EVIDENCE.sentry[0].test('from "convex/react"'),
    false,
  );
  return ok;
}

process.exit(process.argv.includes("--selftest") ? selftest() : check());

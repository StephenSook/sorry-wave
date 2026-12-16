// Fails when user-facing text or docs contain an em dash (U+2014) or en dash (U+2013),
// written as the character or as an HTML entity that renders as one.
// Usage: node scripts/check-text.mjs [--selftest]
import { runCheck } from "./check-cli.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const SCOPE = [
  /^src\//,
  /^e2e(-live)?\//,
  /^docs\//,
  /^data\/README\.md$/,
  /^(README|hackathon|SECURITY|AGENTS)\.md$/,
  /^index\.html$/,
];
const MIN_FILES = 5;
const DASH = /[\u2013\u2014]|&(?:mdash|ndash|#821[12]|#x201[34]);/gi;

/** Returns [line, column] pairs (1-based) of every dash in the text. */
export function findDashes(text) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(DASH)) hits.push([i + 1, m.index + 1]);
  });
  return hits;
}

function listFiles() {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return out.split("\0").filter((f) => f && SCOPE.some((re) => re.test(f)) && existsSync(f));
}

function check() {
  const files = listFiles();
  if (files.length < MIN_FILES) {
    console.error(`FAIL: walked ${files.length} files, fewer than the floor of ${MIN_FILES}.`);
    return 1;
  }
  let bad = 0;
  for (const f of files) {
    for (const [line, col] of findDashes(readFileSync(f, "utf8"))) {
      console.error(`FAIL: dash at ${f}:${line}:${col}`);
      bad++;
    }
  }
  if (bad > 0) {
    console.error(`check-text: ${bad} dash(es). Use a comma, colon, period or hyphen.`);
    return 1;
  }
  console.log(`check-text: clean, ${files.length} files walked.`);
  return 0;
}

function selftest() {
  const cases = [
    ["plain text", 0],
    ["an em \u2014 dash", 1],
    ["a range 3\u20135", 1],
    ["line one\nline two \u2014 here\n\u2013", 2],
    ["hyphen-ated and a - minus", 0],
    ["<p>First &mdash; second &ndash; third</p>", 2],
    ["&#8212; &#x2013; &#X2014;", 3],
    ["&amp; and &minus; stay", 0],
  ];
  let ok = 0;
  for (const [text, want] of cases) {
    const got = findDashes(text).length;
    const pass = got === want;
    console.log(
      `selftest ${pass ? "ok" : "FAILED"}: ${JSON.stringify(text)} -> ${got} (want ${want})`,
    );
    if (!pass) ok = 1;
  }
  return ok;
}

runCheck("check-text", process.argv.includes("--selftest") ? selftest : check);

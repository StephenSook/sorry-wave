// Check every proof in the SECURITY.md threat table. Run after npm ci.
import { readFileSync } from "node:fs";
import ts from "typescript";
import { runCheck } from "./check-cli.mjs";

// Read declarations, so prose, substrings and it.skip cannot stand in for a test.
function titles(file, source) {
  if (file === "scripts/check-public.sh") {
    return new Set([...source.matchAll(/^\s*expect [01] "([^"]+)"\s*$/gm)].map((m) => m[1]));
  }
  const bundle = file === "scripts/check-bundle.mjs";
  if (!bundle && !/\.(test|spec)\.tsx?$/.test(file)) throw Error("not a test file");
  const names = new Set();
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const call = node.expression;
      const name = call.getText();
      if (name === "describe.skip") return;
      const each = ts.isCallExpression(call) && /^(it|test)\.each$/.test(call.expression.getText());
      const title = node.arguments[0];
      if (
        (bundle ? name === "expect" : name === "it" || name === "test" || each) &&
        node.arguments.length >= 2 &&
        ts.isStringLiteralLike(title)
      )
        names.add(title.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return names;
}

function inspect(markdown, read) {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  const header = lines.findIndex((line) =>
    /^\|\s*Threat\s*\|\s*Control\s*\|\s*Proved by\s*\|$/.test(line),
  );
  if (header < 0 || !/^\|(?:\s*:?-+:?\s*\|){3}$/.test(lines[header + 1])) {
    return { count: 0, problems: ["missing threat table header or separator"] };
  }
  const problems = [];
  const cache = new Map();
  let count = 0;
  for (let i = header + 2; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes("|")) continue;
    count++;
    const where = `SECURITY.md:${i + 1}`;
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length !== 5 || cells[0] || cells[4] || !cells[1] || !cells[2]) {
      problems.push(`${where}: expected Threat, Control and Proved by`);
      continue;
    }
    for (const proof of cells[3].split("<br>")) {
      const match = /^`((?:[\w-]+\/)*[\w.-]+)` "([^"]+)"$/.exec(proof.trim());
      if (!match) {
        problems.push(`${where}: name a test file and quoted title in Proved by`);
        continue;
      }
      const [, file, title] = match;
      try {
        if (!cache.has(file)) cache.set(file, titles(file, read(file)));
        if (!cache.get(file).has(title)) problems.push(`${where}: missing "${title}" in ${file}`);
      } catch (error) {
        problems.push(`${where}: ${file}: ${error.message}`);
      }
    }
  }
  if (!count) problems.push("empty threat table");
  return { count, problems };
}

function selftest() {
  // Test data only. A title in a comment or skipped test must not count.
  const header = "| Threat | Control | Proved by |\n| --- | --- | --- |\n";
  const row = (proof) => `| test threat | test control | ${proof} |\n`;
  const source = `it("real title", () => {});
    // it("comment", () => {});
    it.skip("skipped", () => {});
    it.each([1])("case %j", () => {});`;
  const read = (file) => {
    if (file === "example.test.ts") return source;
    throw new Error("missing file");
  };
  const good = '`example.test.ts` "real title"';
  const cases = [
    ["two rows", row(good) + row('`example.test.ts` "case %j"'), 2, true],
    ["empty table", "", 0, false],
    ["blank proof", row(""), 1, false],
    ["missing column", "| threat | control |", 1, false],
    ["missing file", row('`absent.test.ts` "real title"'), 1, false],
    ["partial title", row('`example.test.ts` "real"'), 1, false],
    ["comment", row('`example.test.ts` "comment"'), 1, false],
    ["skipped", row('`example.test.ts` "skipped"'), 1, false],
    ["bad second proof", row(good + '<br>`example.test.ts` "gone"'), 1, false],
    ["bad last row", row(good) + row("missing"), 2, false],
  ];
  let failed = 0;
  for (const [label, rows, expected, valid] of cases) {
    const { count, problems } = inspect(header + rows, read);
    const pass = count === expected && (problems.length === 0) === valid;
    if (!pass) failed++;
    console.log(`selftest ${pass ? "ok" : "FAILED"}: ${label} (${count} rows)`);
  }
  return failed ? 1 : 0;
}

function check() {
  const read = (file) => readFileSync(file, "utf8");
  const { count, problems } = inspect(read("SECURITY.md"), read);
  console.log(`check-threats: checked ${count} rows in SECURITY.md`);
  for (const problem of problems) console.error(`FAIL: ${problem}`);
  return problems.length ? 1 : 0;
}

runCheck("check-threats", process.argv.includes("--selftest") ? selftest : check);

// Bundle budget guard. Run after `npm run build`.
// Reads .bundle-stats/chunks.json (written by the bundle-stats plugin in
// vite.config.ts) and dist/, then checks:
//   - core JS (the entry chunk plus everything it imports statically) is at
//     most 185 KB gzip
//   - three and @react-three are absent from the core
//   - a chunk named "deferred" is at most 60 KB gzip, a chunk named "machine"
//     at most 280 KB gzip (when they exist)
//   - the font files in dist are woff2 only and at most 63,964 bytes in total
// Usage: node scripts/check-bundle.mjs [--selftest]
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

const KB = 1024;
const BUDGET = { core: 185 * KB, deferred: 60 * KB, machine: 280 * KB };
const FORBIDDEN_IN_CORE = [/\/node_modules\/three\//, /\/node_modules\/@react-three\//];
// Saira (32,888 B) plus Nunito Sans (31,076 B): weight axis only, latin subset only.
const FONT_BUDGET = 63964;
const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/;

/** File names of the entry chunks plus their static imports, transitively. */
export function coreChunks(chunks) {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set();
  const stack = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    for (const dep of byName.get(name)?.imports ?? []) stack.push(dep);
  }
  return [...seen];
}

export function forbiddenModules(chunks, names) {
  const hits = [];
  for (const c of chunks.filter((c) => names.includes(c.fileName))) {
    for (const m of c.modules) {
      if (FORBIDDEN_IN_CORE.some((re) => re.test(m))) hits.push(`${c.fileName}: ${m}`);
    }
  }
  return hits;
}

/** Why a set of font files ({ file, bytes }) breaks the font rules. Empty when it passes. */
export function fontProblems(fonts, budget = FONT_BUDGET) {
  const problems = [];
  if (fonts.length === 0) {
    problems.push("no font files in the build, so the font check measured nothing.");
  }
  for (const font of fonts) {
    if (!font.file.endsWith(".woff2")) problems.push(`font that is not woff2: ${font.file}`);
  }
  const total = fonts.reduce((sum, font) => sum + font.bytes, 0);
  if (total > budget) {
    problems.push(`fonts are ${total - budget} B over the budget of ${budget} B.`);
  }
  return problems;
}

/** Every font file under dist, with its size in bytes. */
function fontFiles() {
  return readdirSync("dist", { recursive: true })
    .filter((file) => FONT_FILE.test(file))
    .sort()
    .map((file) => ({ file, bytes: statSync(`dist/${file}`).size }));
}

function gz(file) {
  return gzipSync(readFileSync(`dist/${file}`)).length;
}

function check() {
  const statsPath = ".bundle-stats/chunks.json";
  if (!existsSync(statsPath)) {
    console.error(`FAIL: ${statsPath} is missing. Run npm run build first.`);
    return 1;
  }
  const chunks = JSON.parse(readFileSync(statsPath, "utf8"));
  if (!chunks.some((c) => c.isEntry)) {
    console.error("FAIL: no entry chunk in the build stats.");
    return 1;
  }
  let bad = 0;
  const core = coreChunks(chunks);
  const coreBytes = core.reduce((sum, f) => sum + gz(f), 0);
  console.log(
    `core JS: ${(coreBytes / KB).toFixed(1)} KB gzip in ${core.length} chunk(s), budget 185 KB`,
  );
  if (coreBytes > BUDGET.core) {
    console.error("FAIL: core JS is over budget.");
    bad++;
  }
  for (const hit of forbiddenModules(chunks, core)) {
    console.error(`FAIL: 3D module in the core bundle: ${hit}`);
    bad++;
  }
  for (const [name, budget] of [
    ["deferred", BUDGET.deferred],
    ["machine", BUDGET.machine],
  ]) {
    const chunk = chunks.find((c) => c.name === name);
    if (!chunk) continue;
    const bytes = gz(chunk.fileName);
    console.log(`${name} chunk: ${(bytes / KB).toFixed(1)} KB gzip, budget ${budget / KB} KB`);
    if (bytes > budget) {
      console.error(`FAIL: ${name} chunk is over budget.`);
      bad++;
    }
  }
  const fonts = fontFiles();
  const fontBytes = fonts.reduce((sum, font) => sum + font.bytes, 0);
  console.log(`fonts: ${fontBytes} B in ${fonts.length} file(s), budget ${FONT_BUDGET} B`);
  for (const font of fonts) console.log(`  ${font.bytes} B  ${font.file}`);
  for (const problem of fontProblems(fonts)) {
    console.error(`FAIL: ${problem}`);
    bad++;
  }
  return bad > 0 ? 1 : 0;
}

function selftest() {
  const chunks = [
    { fileName: "a.js", isEntry: true, imports: ["b.js"], modules: ["/src/main.tsx"] },
    { fileName: "b.js", isEntry: false, imports: [], modules: ["/x/node_modules/react/index.js"] },
    {
      fileName: "m.js",
      isEntry: false,
      imports: [],
      modules: ["/x/node_modules/three/build/three.module.js"],
    },
  ];
  let ok = 0;
  const expect = (label, got, want) => {
    const pass = JSON.stringify(got) === JSON.stringify(want);
    console.log(`selftest ${pass ? "ok" : "FAILED"}: ${label}`);
    if (!pass) ok = 1;
  };
  expect("core follows static imports only", coreChunks(chunks).sort(), ["a.js", "b.js"]);
  expect("three outside core is allowed", forbiddenModules(chunks, ["a.js", "b.js"]), []);
  expect("three inside core fails", forbiddenModules(chunks, ["a.js", "m.js"]).length, 1);
  const saira = { file: "assets/saira.woff2", bytes: 32888 };
  const nunito = { file: "assets/nunito-sans.woff2", bytes: 31076 };
  expect("fonts at the budget pass", fontProblems([saira, nunito]), []);
  expect(
    "fonts one byte over the budget fail",
    fontProblems([saira, { ...nunito, bytes: 31077 }]).length,
    1,
  );
  expect("a build with no fonts fails", fontProblems([]).length, 1);
  expect(
    "a font that is not woff2 fails",
    fontProblems([{ file: "assets/saira.woff", bytes: 10 }]).length,
    1,
  );
  return ok;
}

process.exit(process.argv.includes("--selftest") ? selftest() : check());

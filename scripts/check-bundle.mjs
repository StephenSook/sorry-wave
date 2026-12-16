// Bundle budget guard. Run after `npm run build`.
// Reads .bundle-stats/chunks.json (written by the bundle-stats plugin in
// vite.config.ts) and dist/, then checks:
//   - core JS (the entry chunk plus everything it imports statically) is at
//     most 185 KB gzip
//   - three and @react-three are absent from the core
//   - a chunk named "deferred" is at most 60 KB gzip, a chunk named "machine"
//     at most 280 KB gzip (when they exist)
//   - the font files in dist are woff2 only (by name and by signature), none
//     is empty, Saira and Nunito Sans are both there, and together they are at
//     most 63,964 bytes
// Usage: node scripts/check-bundle.mjs [--selftest]
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

const KB = 1024;
const BUDGET = { core: 185 * KB, deferred: 60 * KB, machine: 280 * KB };
const FORBIDDEN_IN_CORE = [/\/node_modules\/three\//, /\/node_modules\/@react-three\//];
// Saira (32,888 B) plus Nunito Sans (31,076 B): weight axis only, latin subset only.
const FONT_BUDGET = 63964;
const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/i;
const WOFF2_FILE = /\.woff2$/i;
// The first four bytes of every woff2 file.
const WOFF2_SIGNATURE = "wOF2";
// The two typefaces the app ships. A build without either one is broken.
const EXPECTED_FONTS = [
  { name: "Saira", file: /(^|\/)saira-latin-wght-normal[-.]/i },
  { name: "Nunito Sans", file: /(^|\/)nunito-sans-latin-wght-normal[-.]/i },
];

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

/** Whether a file name is a font, whatever the case of its extension. */
export function isFontFile(file) {
  return FONT_FILE.test(file);
}

/**
 * Why a set of font files breaks the font rules. Empty when it passes.
 * Each font is { file, bytes, magic }, where magic is its first four bytes as text.
 */
export function fontProblems(fonts, budget = FONT_BUDGET) {
  const problems = [];
  if (fonts.length === 0) {
    problems.push("no font files in the build, so the font check measured nothing.");
  }
  for (const expected of EXPECTED_FONTS) {
    if (!fonts.some((font) => expected.file.test(font.file))) {
      problems.push(`${expected.name} is missing from the build.`);
    }
  }
  for (const font of fonts) {
    if (!WOFF2_FILE.test(font.file)) {
      problems.push(`font that is not woff2: ${font.file}`);
    } else if (font.bytes === 0) {
      problems.push(`empty font file: ${font.file}`);
    } else if (font.magic !== WOFF2_SIGNATURE) {
      problems.push(`font file does not start with the woff2 signature: ${font.file}`);
    }
  }
  const total = fonts.reduce((sum, font) => sum + font.bytes, 0);
  if (total > budget) {
    problems.push(`fonts are ${total - budget} B over the budget of ${budget} B.`);
  }
  return problems;
}

/** Every font file under dist, with its size in bytes and its first four bytes. */
function fontFiles() {
  return readdirSync("dist", { recursive: true })
    .filter(isFontFile)
    .sort()
    .map((file) => ({
      file,
      bytes: statSync(`dist/${file}`).size,
      magic: readFileSync(`dist/${file}`).subarray(0, 4).toString("latin1"),
    }));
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
  const saira = { file: "assets/saira-latin-wght-normal-ab12.woff2", bytes: 32888, magic: "wOF2" };
  const nunito = {
    file: "assets/nunito-sans-latin-wght-normal-cd34.woff2",
    bytes: 31076,
    magic: "wOF2",
  };
  expect("fonts at the budget pass", fontProblems([saira, nunito]), []);
  expect(
    "fonts one byte over the budget fail",
    fontProblems([saira, { ...nunito, bytes: 31077 }]).length,
    1,
  );
  expect("a build with no fonts fails", fontProblems([]).length > 0, true);
  const fails = (label, fonts, why) =>
    expect(label, fontProblems(fonts).filter((problem) => problem.includes(why)).length > 0, true);
  fails(
    "a font that is not woff2 fails",
    [saira, nunito, { file: "assets/old.woff", bytes: 10, magic: "wOFF" }],
    "not woff2",
  );
  fails("a build with Saira only fails", [saira], "Nunito Sans is missing");
  fails("a build with Nunito Sans only fails", [nunito], "Saira is missing");
  fails(
    "an empty font file fails",
    [
      { ...saira, bytes: 0, magic: "" },
      { ...nunito, bytes: 0, magic: "" },
    ],
    "empty font file",
  );
  fails(
    "a file without the woff2 signature fails",
    [saira, { ...nunito, magic: "<htm" }],
    "woff2 signature",
  );
  expect("a font extension in capitals is seen", isFontFile("assets/Old.TTF"), true);
  expect("a script is not a font", isFontFile("assets/index-abc.js"), false);
  fails(
    "a font with its extension in capitals still has to be woff2",
    [saira, nunito, { file: "assets/Old.TTF", bytes: 10, magic: "\u0000\u0001\u0000\u0000" }],
    "not woff2",
  );
  expect(
    "woff2 in capitals passes",
    fontProblems([
      { ...saira, file: "assets/SAIRA-LATIN-WGHT-NORMAL-AB12.WOFF2" },
      { ...nunito, file: "assets/Nunito-Sans-Latin-Wght-Normal-CD34.WOFF2" },
    ]),
    [],
  );
  return ok;
}

process.exit(process.argv.includes("--selftest") ? selftest() : check());

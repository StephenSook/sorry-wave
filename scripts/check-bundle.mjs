// Bundle budget guard. Run after `npm run build`.
// Reads .bundle-stats/chunks.json (written by the bundle-stats plugin in
// vite.config.ts) and dist/, then checks:
//   - core JS (the entry chunk plus everything it imports statically) is at
//     most 185 KB gzip, measured on the app that ships: the core must hold a
//     Convex deployment URL, since a build without VITE_CONVEX_URL drops the
//     connected app and measures about 20 KB less than what users download
//   - three and @react-three are absent from the core
//   - no file in dist contains a server key name or the CI speech key marker
//   - a chunk named "deferred" is at most 60 KB gzip, and the lazy time view
//     with its non-core imports totals at most 280 KB gzip (when they exist)
//   - the font files in dist are woff2 only (by name and by signature), each
//     is a whole file of a believable size (at least 20,000 bytes, and as long
//     as its own header says), Saira and Nunito Sans are both there and are
//     not the same file twice, and together they are at most 63,964 bytes
//   - dist/status.json (written by the status-file plugin) holds exactly a sha,
//     null or a full commit SHA, and an ISO builtAt
// Usage: node scripts/check-bundle.mjs [--selftest]
import { runCheck } from "./check-cli.mjs";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, readdirSync } from "node:fs";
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
// A woff2 header holds the length of the whole file in bytes 8 to 11, big endian.
const WOFF2_LENGTH_AT = 8;
// The smallest font file the build may hold. The two real files are 32,888 B
// and 31,076 B, so this is about two thirds of the smaller one: room for a
// leaner subset, and far above a stub that only carries the signature.
const FONT_MIN_BYTES = 20000;
// The two typefaces the app ships. A build without either one is broken.
const EXPECTED_FONTS = [
  { name: "Saira", file: /(^|\/)saira-latin-wght-normal[-.]/i },
  { name: "Nunito Sans", file: /(^|\/)nunito-sans-latin-wght-normal[-.]/i },
];

/** File names of the entry chunks plus their static imports, transitively. */
export function coreChunks(chunks, roots = chunks.filter((c) => c.isEntry)) {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set();
  const stack = roots.map((c) => c.fileName);
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    for (const dep of byName.get(name)?.imports ?? []) stack.push(dep);
  }
  return [...seen];
}

// Follow the module id even when the bundler changes the output name or splits vendors.
function machineChunks(chunks, core) {
  const roots = chunks.filter((c) =>
    c.modules.some((id) => /\/src\/machine\/TimeMachine\.tsx$/.test(id)),
  );
  const lazy = coreChunks(chunks, roots).filter((name) => !core.includes(name));
  return roots.length === 1 && lazy.includes(roots[0].fileName) ? lazy : [];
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
 * Each font is { file, bytes, magic, declaredBytes, sha256 }: magic is its
 * first four bytes as text, declaredBytes is the file length its woff2 header
 * states (null when the file is too short to hold one), sha256 is a hash of
 * its content.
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
    } else if (font.bytes < FONT_MIN_BYTES) {
      problems.push(
        `font file is too small to be a real font (${font.bytes} B, at least ${FONT_MIN_BYTES} B): ${font.file}`,
      );
    } else if (font.declaredBytes !== font.bytes) {
      problems.push(
        `font file is ${font.bytes} B but its woff2 header says ${font.declaredBytes} B: ${font.file}`,
      );
    }
  }
  const byContent = new Map();
  for (const font of fonts) {
    byContent.set(font.sha256, [...(byContent.get(font.sha256) ?? []), font.file]);
  }
  for (const files of byContent.values()) {
    if (files.length > 1) problems.push(`font files with the same content: ${files.join(", ")}`);
  }
  const total = fonts.reduce((sum, font) => sum + font.bytes, 0);
  if (total > budget) {
    problems.push(`fonts are ${total - budget} B over the budget of ${budget} B.`);
  }
  return problems;
}

/** Every font file under dist, with the facts fontProblems needs about it. */
function fontFiles() {
  return readdirSync("dist", { recursive: true })
    .filter(isFontFile)
    .sort()
    .map((file) => {
      const content = readFileSync(`dist/${file}`);
      return {
        file,
        bytes: content.length,
        magic: content.subarray(0, 4).toString("latin1"),
        declaredBytes:
          content.length >= WOFF2_LENGTH_AT + 4 ? content.readUInt32BE(WOFF2_LENGTH_AT) : null,
        sha256: createHash("sha256").update(content).digest("hex"),
      };
    });
}

/**
 * Problems with dist/status.json (undefined text means the file is missing): it must
 * hold exactly a sha (null, or a full 40-character commit SHA) and an ISO builtAt.
 */
export function statusProblems(text) {
  if (text === undefined) return ["dist/status.json is missing; the build writes it"];
  let status;
  try {
    status = JSON.parse(text);
  } catch {
    return ["dist/status.json is not JSON"];
  }
  const problems = [];
  const keys = Object.keys(status ?? {}).sort();
  if (JSON.stringify(keys) !== JSON.stringify(["builtAt", "sha"])) {
    problems.push(`dist/status.json has fields ${keys.join(", ")}; expected builtAt and sha`);
  } else if (status.sha !== null && !/^[0-9a-f]{40}$/.test(status.sha)) {
    problems.push(`dist/status.json sha ${JSON.stringify(status.sha)} is not a full commit SHA`);
  } else if (Number.isNaN(Date.parse(status.builtAt))) {
    problems.push(`dist/status.json builtAt ${JSON.stringify(status.builtAt)} is not a time`);
  }
  return problems;
}

function gz(file) {
  return gzipSync(readFileSync(`dist/${file}`)).length;
}

/** True when the core holds a Convex deployment URL, so it is the connected app that ships. */
function connectedCore(texts) {
  return texts.some((text) => /https:\/\/[a-z0-9-]+\.convex\.cloud/.test(text));
}

function hasServerKey(text) {
  return /ASSEMBLYAI_API_KEY|SENTRY_AUTH_TOKEN|CONVEX_DEPLOY_KEY|test-only-speech-key-marker/.test(
    text,
  );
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
  const files = readdirSync("dist", { recursive: true, withFileTypes: true }).filter((f) =>
    f.isFile(),
  );
  console.log(`server key scan: ${files.length} files in dist`);
  if (!files.length) throw new Error("no files in dist");
  for (const file of files) {
    const path = `${file.parentPath}/${file.name}`;
    if (hasServerKey(readFileSync(path, "utf8"))) {
      console.error(`FAIL: server key name or test marker in ${path}`);
      bad++;
    }
  }
  console.log(
    `core JS: ${(coreBytes / KB).toFixed(1)} KB gzip in ${core.length} chunk(s), budget 185 KB`,
  );
  if (!connectedCore(core.map((f) => readFileSync(`dist/${f}`, "utf8")))) {
    console.error(
      "FAIL: the core holds no Convex URL, so this is the unconfigured app, not the one that ships. Build with VITE_CONVEX_URL set.",
    );
    bad++;
  }
  if (coreBytes > BUDGET.core) {
    console.error("FAIL: core JS is over budget.");
    bad++;
  }
  for (const hit of forbiddenModules(chunks, core)) {
    console.error(`FAIL: 3D module in the core bundle: ${hit}`);
    bad++;
  }
  const machine = machineChunks(chunks, core);
  const bytes3d = machine.reduce((sum, file) => sum + gz(file), 0);
  console.log(`scanned ${chunks.length} chunks, core: ${core.join(", ")}`);
  console.log(
    `machine: ${(bytes3d / KB).toFixed(1)} KB gzip, budget 280 KB: ${machine.join(", ")}`,
  );
  if (!machine.length || !forbiddenModules(chunks, machine).length) {
    console.error("FAIL: missing lazy time view or its 3D modules.");
    bad++;
  }
  if (bytes3d > BUDGET.machine) {
    console.error("FAIL: machine JS is over budget.");
    bad++;
  }
  for (const chunk of chunks.filter((c) => c.name === "deferred")) {
    const name = chunk.name;
    const budget = BUDGET.deferred;
    const bytes = gz(chunk.fileName);
    console.log(
      `${name} chunk ${chunk.fileName}: ${(bytes / KB).toFixed(1)} KB gzip, budget ${budget / KB} KB`,
    );
    if (bytes > budget) {
      console.error(`FAIL: ${name} chunk ${chunk.fileName} is over budget.`);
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
  const statusPath = "dist/status.json";
  const statusText = existsSync(statusPath) ? readFileSync(statusPath, "utf8") : undefined;
  if (statusText !== undefined) console.log(`status.json: ${statusText.trim()}`);
  for (const problem of statusProblems(statusText)) {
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
  const view = {
    fileName: "view.js",
    imports: ["m.js", "b.js"],
    modules: ["/src/machine/TimeMachine.tsx"],
  };
  expect(
    "machine counts split dependencies once and excludes core",
    machineChunks([...chunks, view], coreChunks(chunks)).sort(),
    ["m.js", "view.js"],
  );
  expect(
    "missing view cannot pass as a zero byte chunk",
    machineChunks(chunks, coreChunks(chunks)),
    [],
  );
  // TEST DATA only. CI builds with this marker in place of the server key.
  expect(
    "a speech key marker in the browser bundle fails",
    hasServerKey('const k="test-only-speech-key-marker"'),
    true,
  );
  expect("a server key reference fails", hasServerKey("process.env.ASSEMBLYAI_API_KEY"), true);
  expect("a public DSN is allowed", hasServerKey("import.meta.env.VITE_SENTRY_DSN"), false);
  expect(
    "a core with a Convex URL is the connected app",
    connectedCore(["x", 'new Ab("https://ci-placeholder.convex.cloud")']),
    true,
  );
  expect("a core with no Convex URL fails", connectedCore(['const a="https://x.test"']), false);
  expect("a core with no files fails", connectedCore([]), false);
  // A sound font record: the header length agrees with the size, and the
  // content is its own (the hash here stands in for a real sha256).
  const font = (file, bytes) => ({
    file,
    bytes,
    magic: "wOF2",
    declaredBytes: bytes,
    sha256: `hash of ${file}`,
  });
  const saira = font("assets/saira-latin-wght-normal-ab12.woff2", 32888);
  const nunito = font("assets/nunito-sans-latin-wght-normal-cd34.woff2", 31076);
  expect("fonts at the budget pass", fontProblems([saira, nunito]), []);
  expect(
    "fonts one byte over the budget fail",
    fontProblems([saira, font(nunito.file, 31077)]).length,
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
  fails(
    "files that hold only the four signature bytes fail",
    [
      { ...saira, bytes: 4, declaredBytes: null },
      { ...nunito, bytes: 4, declaredBytes: null },
    ],
    "too small",
  );
  fails(
    "a font just under the smallest size fails",
    [saira, font(nunito.file, 19999)],
    "too small",
  );
  expect(
    "a font at the smallest size passes that rule",
    fontProblems([saira, font(nunito.file, 20000)]),
    [],
  );
  fails("a font cut short fails", [saira, { ...nunito, bytes: 25000 }], "header says 31076 B");
  fails(
    "a font with bytes added after its end fails",
    [{ ...saira, bytes: 32000, declaredBytes: 31000 }, nunito],
    "header says 31000 B",
  );
  fails(
    "one font under both names fails",
    [{ ...nunito, file: saira.file }, nunito],
    "same content",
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
      font("assets/SAIRA-LATIN-WGHT-NORMAL-AB12.WOFF2", 32888),
      font("assets/Nunito-Sans-Latin-Wght-Normal-CD34.WOFF2", 31076),
    ]),
    [],
  );
  const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
  const at = "2026-12-16T07:00:00.000Z";
  const status = (body) => statusProblems(JSON.stringify(body));
  expect("a status with a release passes", status({ sha, builtAt: at }), []);
  expect("a local status with no release passes", status({ sha: null, builtAt: at }), []);
  expect("a missing status.json fails", statusProblems(undefined).length, 1);
  expect("a status.json that is not JSON fails", statusProblems("{sha").length, 1);
  expect("a short sha fails", status({ sha: sha.slice(0, 7), builtAt: at }).length, 1);
  expect("an empty sha fails", status({ sha: "", builtAt: at }).length, 1);
  expect("a missing sha fails", status({ builtAt: at }).length, 1);
  expect("a builtAt that is not a time fails", status({ sha, builtAt: "soon" }).length, 1);
  expect("an extra field fails", status({ sha, builtAt: at, branch: "main" }).length, 1);
  return ok;
}

runCheck("check-bundle", process.argv.includes("--selftest") ? selftest : check);

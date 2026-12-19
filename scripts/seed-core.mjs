// What scripts/seed.mjs (local) and scripts/seed-prod.mjs (production) share: argument parsing,
// the private folder, reading and checking each corner's files against its manifest, batching,
// the `npx convex run` runner and the seed calls for one corner. Every check here runs before
// anything is sent. Nothing here prints a record's contents.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import {
  cornerProblem,
  keyListText,
  recordsProblem,
  SOURCE_KINDS,
  SOURCES,
} from "../data/record-checks.mjs";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Matches MAX_RECORDS_PER_CALL in convex/seed.ts. */
const MAX_RECORDS_PER_CALL = 500;
/** Keeps each `npx convex run` argument far below the shell's argument size limit. */
const MAX_BATCH_BYTES = 200_000;

export function fail(message) {
  throw new Error(message);
}

/**
 * --dry-run, --data-dir DIR, --private-dir DIR and --discard-refresh, plus --deployment NAME
 * when withDeployment is set. Refuses anything else, and a private folder inside the repo.
 * --discard-refresh lets a re-seed hide the records the daily refresh added since the corner's
 * last seed; without it, seed:upsertCorner refuses such a corner before any write.
 */
export function parseSeedArgs(argv, { withDeployment = false } = {}) {
  const opts = {
    dryRun: false,
    dataDir: join(ROOT, "data"),
    privateDir: undefined,
    deployment: undefined,
    discardRefresh: false,
    corner: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (what) => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) fail(`${arg} needs a ${what}`);
      return v;
    };
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--data-dir") opts.dataDir = resolve(next("folder"));
    else if (arg === "--private-dir") opts.privateDir = resolve(next("folder"));
    else if (arg === "--discard-refresh") opts.discardRefresh = true;
    else if (arg === "--corner") opts.corner = next("corner slug");
    else if (withDeployment && arg === "--deployment") opts.deployment = next("deployment name");
    else fail(`unknown argument "${arg}"`);
  }
  if (!opts.privateDir && process.env.SORRY_WAVE_PRIVATE_DIR) {
    opts.privateDir = resolve(process.env.SORRY_WAVE_PRIVATE_DIR);
  }
  // A folder that was named but does not exist is a mistake, not "no private rows": without
  // this, a typo would seed Georgia corners with no records instead of stopping.
  if (opts.privateDir && !statSync(opts.privateDir, { throwIfNoEntry: false })?.isDirectory()) {
    fail(`missing private folder: ${opts.privateDir}`);
  }
  opts.privateDir ??= defaultPrivateDir();
  const inRepo = relative(ROOT, opts.privateDir);
  if (inRepo === "" || (!inRepo.startsWith("..") && !isAbsolute(inRepo))) {
    fail(`the private folder ${opts.privateDir} is inside the repo; keep Georgia rows outside it`);
  }
  return opts;
}

/** <project>/research/data, where the checkout is <project>/app or <project>/wt/<lane>. */
function defaultPrivateDir() {
  const parent = dirname(resolve(ROOT));
  const project = basename(parent) === "wt" ? dirname(parent) : parent;
  return join(project, "research", "data");
}

/**
 * The corners to send: all of them, or only the one `--corner` names. Every file is still
 * checked first. A Georgia update goes in with `--corner`, so it never meets the records the
 * daily refresh added to Chicago and New York.
 */
export function cornersToSeed(corners, { corner }) {
  if (corner === undefined) return corners;
  const chosen = corners.filter((c) => c.slug === corner);
  if (chosen.length === 0) {
    fail(`--corner "${corner}" is not one of ${corners.map((c) => c.slug).join(", ")}`);
  }
  return chosen;
}

export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The corner slugs in <dataDir>/corners, sorted. Refuses unless they are exactly the corners in
 * data/record-checks.mjs (SOURCES): a file for an unknown corner, or no file for a known one,
 * stops the seed before any call, so a missing file can never give a seed of fewer corners.
 */
export function cornerSlugs(dataDir) {
  const folder = join(dataDir, "corners");
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    fail(`missing corner folder: ${folder}`);
  }
  const slugs = readdirSync(folder)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
  for (const slug of slugs) {
    if (!Object.prototype.hasOwnProperty.call(SOURCES, slug)) {
      fail(`${slug}: not one of the corners in data/record-checks.mjs`);
    }
  }
  for (const slug of Object.keys(SOURCES).sort()) {
    if (!slugs.includes(slug)) {
      fail(`${slug}: no corner file at ${join(folder, `${slug}.json`)}; refusing to seed`);
    }
  }
  return slugs;
}

/** Reads and checks one corner. Returns its upsertCorner arguments and its records, if any. */
export function loadCorner(slug, opts) {
  const corner = readJson(join(opts.dataDir, "corners", `${slug}.json`));
  const manifestFile = join(opts.dataDir, "snapshots", slug, "manifest.json");
  if (!existsSync(manifestFile)) fail(`${slug}: no manifest at ${manifestFile}`);
  const manifest = readJson(manifestFile);
  if (corner.slug !== slug) fail(`${slug}: the corner file names slug "${corner.slug}"`);
  if (!Object.prototype.hasOwnProperty.call(SOURCE_KINDS, slug)) {
    fail(`${slug}: not one of the corners in data/record-checks.mjs`);
  }
  if (!/^[0-9a-f]{64}$/.test(manifest.sha256)) fail(`${slug}: the manifest has no sha256`);
  if (!Number.isInteger(manifest.row_count) || manifest.row_count < 0) {
    fail(`${slug}: the manifest has no row_count`);
  }

  const cornerArgs = {
    slug,
    city: corner.city,
    radiusM: manifest.radius_m,
    legs: corner.legs.map(({ legId, name, bearingDeg }) => ({ legId, name, bearingDeg })),
    snapshotSha256: manifest.sha256,
    windowStart: manifest.window_start,
    windowEnd: manifest.window_end,
    // The Georgia credit names the snapshot by this time's UTC day (data/attribution.ts).
    retrievedAt: manifest.retrieved_at,
  };
  // Every check seed:upsertCorner makes, from the same table (data/record-checks.mjs). The key
  // list needs the records, so it is checked below, on the exact arguments that are sent.
  checkCorner(slug, { ...cornerArgs, createOnly: true });

  const inRepo = manifest.records_in_repo === true;
  const file = inRepo
    ? join(opts.dataDir, "snapshots", slug, "records.json")
    : join(opts.privateDir, "baked", slug, "records.json");
  if (!existsSync(file)) {
    if (inRepo) fail(`${slug}: records.json is missing at ${file}`);
    // No rows to send: only create a missing corner, which binds no key list.
    const createOnly = { ...cornerArgs, createOnly: true };
    checkCorner(slug, createOnly);
    return { slug, manifest, cornerArgs: createOnly, records: undefined, file };
  }

  const bytes = readFileSync(file);
  const got = sha256(bytes);
  if (got !== manifest.sha256) {
    fail(
      `${slug}: records.json has sha256 ${got}, the manifest says ${manifest.sha256}; refusing to seed`,
    );
  }
  const records = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(records)) fail(`${slug}: records.json is not a list; refusing to seed`);
  if (records.length !== manifest.row_count) {
    fail(
      `${slug}: records.json holds ${records.length} rows, manifest says ${manifest.row_count}; refusing to seed`,
    );
  }
  const problem = recordsProblem(records, {
    source: SOURCES[slug],
    sourceKind: SOURCE_KINDS[slug],
    legIds: new Set(cornerArgs.legs.map((l) => l.legId)),
  });
  if (problem !== undefined) {
    fail(`${slug}: row ${problem.index + 1} of records.json ${problem.reason}; refusing to seed`);
  }
  // Binds the snapshot to exactly these keys: seed:finishRecords refuses any other key list.
  const bound = {
    ...cornerArgs,
    rowCount: records.length,
    keysSha256: sha256(keyListText(records.map((r) => r.sourceKey))),
  };
  checkCorner(slug, bound);
  return { slug, manifest, cornerArgs: bound, records, file };
}

/**
 * Refuses when two corners' records share a (source, sourceKey) pair. Convex keeps each pair on
 * one corner (seed:upsertRecords), so a shared pair would stop the seed partway, after earlier
 * corners were written. Each file passes loadCorner on its own, so this looks across all of
 * them. The message names the two corners and how many keys they share, never the keys.
 */
export function checkSharedKeys(corners) {
  /** @type {Map<string, Map<string, string>>} source, then sourceKey, to the corner holding it */
  const owners = new Map();
  /** @type {Map<string, Map<string, number>>} corner, then a later corner, to keys shared */
  const shared = new Map();
  for (const c of corners) {
    if (c.records === undefined) continue;
    const source = SOURCES[c.slug];
    if (!owners.has(source)) owners.set(source, new Map());
    const keys = owners.get(source);
    for (const { sourceKey } of c.records) {
      const owner = keys.get(sourceKey);
      if (owner === undefined) {
        keys.set(sourceKey, c.slug);
        continue;
      }
      if (!shared.has(owner)) shared.set(owner, new Map());
      const counts = shared.get(owner);
      counts.set(c.slug, (counts.get(c.slug) ?? 0) + 1);
    }
  }
  for (const [first, counts] of shared) {
    for (const [second, n] of counts) {
      fail(
        `${first} and ${second} share ${n} ${SOURCES[first]} sourceKey(s); refusing to seed, ` +
          "since a sourceKey belongs to one corner and the seed would stop partway",
      );
    }
  }
}

/** Refuses a corner whose upsertCorner arguments seed:upsertCorner would refuse. */
function checkCorner(slug, args) {
  const reason = cornerProblem(args);
  if (reason !== undefined) fail(`${slug}: ${reason}; refusing to seed`);
}

/** Batches of at most MAX_RECORDS_PER_CALL rows and about MAX_BATCH_BYTES of JSON. */
export function batches(records) {
  const out = [];
  let current = [];
  let bytes = 0;
  for (const record of records) {
    const size = JSON.stringify(record).length + 1;
    if (
      current.length > 0 &&
      (current.length === MAX_RECORDS_PER_CALL || bytes + size > MAX_BATCH_BYTES)
    ) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(record);
    bytes += size;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/**
 * A function that runs one Convex function through `npx convex run` with exactly `env`, and
 * returns its JSON result. `explain(err, fn)` gives the words for a failed call and
 * `unparsed(stdout, fn)` the words for output that is not JSON; `redact(text)` cleans every
 * message before it is thrown.
 */
export function convexRunner({
  env,
  explain,
  unparsed = (stdout) => stdout.trim().slice(0, 200),
  redact = (text) => text,
}) {
  return (fn, args) => {
    let stdout;
    try {
      stdout = execFileSync("npx", ["convex", "run", fn, JSON.stringify(args)], {
        cwd: ROOT,
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (err) {
      fail(redact(`${fn} failed: ${explain(err, fn)}`));
    }
    try {
      return JSON.parse(stdout);
    } catch {
      fail(redact(`${fn} returned something that is not JSON: ${unparsed(stdout, fn)}`));
    }
  };
}

/**
 * Seeds one corner: upsertCorner, upsertRecords in batches, finishRecords. Prints counts only.
 * With discardRefresh, both calls that guard the refresh's records are told to drop them.
 */
export function seedCorner(run, c, { discardRefresh = false } = {}) {
  const discard = discardRefresh ? { discardRefresh: true } : {};
  if (c.records === undefined) {
    // No rows to seed: never stage or change an existing corner, only create a missing one.
    // loadCorner set createOnly on these arguments.
    const created = run("seed:upsertCorner", c.cornerArgs);
    // A corner inserted here stays off the page until a seed with its records finishes.
    const what =
      created.change === "inserted"
        ? "inserted with no records, kept off the page"
        : "left as it is";
    console.log(`${c.slug}: corner ${what}; records skipped (no private file)`);
    return;
  }
  const corner = run("seed:upsertCorner", { ...c.cornerArgs, ...discard });
  const totals = { inserted: 0, updated: 0, unchanged: 0 };
  for (const batch of batches(c.records)) {
    const r = run("seed:upsertRecords", {
      slug: c.slug,
      snapshotSha256: c.manifest.sha256,
      fileSha256: c.manifest.sha256,
      records: batch,
    });
    totals.inserted += r.inserted;
    totals.updated += r.updated;
    totals.unchanged += r.unchanged;
  }
  const finish = run("seed:finishRecords", {
    slug: c.slug,
    snapshotSha256: c.manifest.sha256,
    sourceKeys: c.records.map((r) => r.sourceKey),
    ...discard,
  });
  if (finish.active !== c.manifest.row_count) {
    fail(
      `${c.slug}: ${finish.active} active records after seeding, manifest says ${c.manifest.row_count}`,
    );
  }
  // A staged snapshot moves onto the corner only here, after every batch was written.
  const moved = finish.corner === "updated" ? ", now on this snapshot" : "";
  console.log(
    `${c.slug}: corner ${corner.change}${moved}; records ${totals.inserted} inserted, ` +
      `${totals.updated} updated, ${totals.unchanged} unchanged; ${finish.revealed} shown, ` +
      `${finish.removed} removed; ${finish.active} active`,
  );
}

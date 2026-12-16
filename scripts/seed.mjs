// Seeds the four corners and their crash records into the LOCAL Convex deployment.
// Usage: npm run seed [-- --dry-run] [--data-dir DIR] [--private-dir DIR]
//
// 1. Reads data/corners/<slug>.json and data/snapshots/<slug>/manifest.json for each corner.
// 2. Reads each corner's records.json. NYC and Chicago are committed in data/snapshots.
//    Georgia rows stay outside the repo, in <private-dir>/baked/<slug>/records.json, where
//    <private-dir> is SORRY_WAVE_PRIVATE_DIR or <project>/research/data (the same folder
//    scripts/data/snapshot_lib.py uses). A missing Georgia file is skipped with a printed
//    line: an existing corner and its rows are left exactly as they are, and only a corner
//    that does not exist yet is created, with no records.
// 3. Checks every file's sha256 and row count against its manifest, and every row with the
//    same rules seed:upsertRecords applies (data/record-checks.mjs), before anything is sent.
//    It stops at the first problem, so a bad row cannot stop a seed halfway through.
// 4. Calls seed:upsertCorner, then seed:upsertRecords in batches of at most 500 rows, then
//    seed:finishRecords, through `npx convex run`. Every call is idempotent, so a second run
//    changes nothing. A new snapshot moves onto an existing corner, and its new rows show,
//    only in seed:finishRecords; a run that stops before then leaves the corner as it was.
// It refuses to run while CONVEX_DEPLOY_KEY is set or when the deployment is not a local one
// (anonymous: or local:). It prints counts only, never record contents.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Matches MAX_RECORDS_PER_CALL in convex/seed.ts. */
const MAX_RECORDS_PER_CALL = 500;
/** Keeps each `npx convex run` argument far below the shell's argument size limit. */
const MAX_BATCH_BYTES = 200_000;

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const opts = { dryRun: false, dataDir: join(ROOT, "data"), privateDir: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) fail(`${arg} needs a folder`);
      return resolve(v);
    };
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--data-dir") opts.dataDir = value();
    else if (arg === "--private-dir") opts.privateDir = value();
    else fail(`unknown argument "${arg}"`);
  }
  if (!opts.privateDir && process.env.SORRY_WAVE_PRIVATE_DIR) {
    opts.privateDir = resolve(process.env.SORRY_WAVE_PRIVATE_DIR);
  }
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

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Reads and checks one corner. Returns its upsertCorner arguments and its records, if any. */
function loadCorner(slug, opts, { recordsProblem, SOURCE_KINDS }) {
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
  };

  const inRepo = manifest.records_in_repo === true;
  const file = inRepo
    ? join(opts.dataDir, "snapshots", slug, "records.json")
    : join(opts.privateDir, "baked", slug, "records.json");
  if (!existsSync(file)) {
    if (inRepo) fail(`${slug}: records.json is missing at ${file}`);
    return { slug, manifest, cornerArgs, records: undefined, file };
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
    sourceKind: SOURCE_KINDS[slug],
    legIds: new Set(cornerArgs.legs.map((l) => l.legId)),
  });
  if (problem !== undefined) {
    fail(`${slug}: row ${problem.index + 1} of records.json ${problem.reason}; refusing to seed`);
  }
  return { slug, manifest, cornerArgs, records, file };
}

/** Batches of at most MAX_RECORDS_PER_CALL rows and about MAX_BATCH_BYTES of JSON. */
function batches(records) {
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

/** The local deployment name, or an error naming why this is not a local deployment. */
function localDeployment() {
  if (process.env.CONVEX_DEPLOY_KEY) {
    fail("CONVEX_DEPLOY_KEY is set; this script seeds the local deployment only. Unset it first.");
  }
  let name = process.env.CONVEX_DEPLOYMENT;
  const envLocal = join(ROOT, ".env.local");
  if (!name && existsSync(envLocal)) {
    const line = readFileSync(envLocal, "utf8")
      .split("\n")
      .find((l) => l.startsWith("CONVEX_DEPLOYMENT="));
    name = line?.slice("CONVEX_DEPLOYMENT=".length).split("#")[0].trim().replace(/^"|"$/g, "");
  }
  if (!name) {
    fail("no local Convex deployment: run `npm run dev:backend` first, it writes .env.local");
  }
  if (!/^(anonymous|local):[A-Za-z0-9_-]+$/.test(name)) {
    fail(`CONVEX_DEPLOYMENT "${name}" is not a local deployment (anonymous: or local:)`);
  }
  return name;
}

function convexRunner(deployment) {
  // Pin the child to the checked deployment and drop anything that could point it elsewhere.
  const env = { ...process.env, CONVEX_DEPLOYMENT: deployment };
  delete env.CONVEX_DEPLOY_KEY;
  delete env.CONVEX_SELF_HOSTED_URL;
  delete env.CONVEX_SELF_HOSTED_ADMIN_KEY;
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
      fail(`${fn} failed: ${String(err.stderr || err.message).trim()}`);
    }
    try {
      return JSON.parse(stdout);
    } catch {
      fail(`${fn} returned something that is not JSON: ${stdout.trim().slice(0, 200)}`);
    }
  };
}

function seedCorner(run, c) {
  if (c.records === undefined) {
    // No rows to seed: never stage or change an existing corner, only create a missing one.
    const created = run("seed:upsertCorner", { ...c.cornerArgs, createOnly: true });
    const what = created.change === "inserted" ? "inserted with no records" : "left as it is";
    console.log(`${c.slug}: corner ${what}; records skipped (no private file)`);
    return;
  }
  const corner = run("seed:upsertCorner", c.cornerArgs);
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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const deployment = opts.dryRun ? undefined : localDeployment();

  const slugs = readdirSync(join(opts.dataDir, "corners"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
  if (slugs.length === 0) fail(`no corner files in ${join(opts.dataDir, "corners")}`);

  // Check every file before sending anything.
  const checks = await import("../data/record-checks.mjs");
  for (const slug of Object.keys(checks.SOURCE_KINDS)) {
    if (!slugs.includes(slug))
      fail(`missing corner file: ${join(opts.dataDir, "corners", slug + ".json")}`);
  }
  const corners = slugs.map((slug) => loadCorner(slug, opts, checks));
  for (const c of corners) {
    if (c.records === undefined) {
      console.log(
        `${c.slug}: private records file not found at ${c.file}; an existing corner and its ` +
          "rows are left as they are",
      );
    } else {
      console.log(`${c.slug}: ${c.records.length} records, sha256 matches the manifest`);
    }
  }
  if (opts.dryRun) {
    console.log("dry run: nothing was sent to Convex");
    return;
  }

  const run = convexRunner(deployment);
  console.log(`seeding ${deployment}`);
  for (const c of corners) seedCorner(run, c);
}

try {
  await main();
} catch (err) {
  console.error(`seed: ${err.message}`);
  process.exit(1);
}

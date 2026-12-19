// Seeds the four corners and their crash records into the LOCAL Convex deployment.
// Usage: npm run seed [-- --dry-run] [--corner SLUG] [--data-dir DIR] [--private-dir DIR]
//        [--discard-refresh]
// --corner sends one corner only; every file is still checked.
//
// 1. Reads data/corners/<slug>.json and data/snapshots/<slug>/manifest.json for each corner,
//    and refuses unless data/corners holds a file for exactly the corners in
//    data/record-checks.mjs (no unknown one, none missing).
// 2. Reads each corner's records.json. NYC and Chicago are committed in data/snapshots.
//    Georgia rows stay outside the repo, in <private-dir>/baked/<slug>/records.json, where
//    <private-dir> is SORRY_WAVE_PRIVATE_DIR or <project>/research/data (the same folder
//    scripts/data/snapshot_lib.py uses). A missing Georgia file is skipped with a printed
//    line: an existing corner and its rows are left exactly as they are, and only a corner
//    that does not exist yet is created, with no records. Such a corner stays off the page
//    (convex/corners.ts treats it as unknown) until a seed with its records finishes.
// 3. Checks every file's sha256 and row count against its manifest, and every row with the
//    same rules seed:upsertRecords applies (data/record-checks.mjs), before anything is sent.
//    It also refuses two files that share a sourceKey of one source, which Convex would refuse
//    partway. It stops at the first problem, so a bad row cannot stop a seed halfway through.
// 4. Calls seed:upsertCorner, then seed:upsertRecords in batches of at most 500 rows, then
//    seed:finishRecords, through `npx convex run`. Every call is idempotent, so a second run
//    changes nothing. A new snapshot moves onto an existing corner, and its new rows show,
//    only in seed:finishRecords; a run that stops before then leaves the corner as it was.
//    seed:upsertCorner binds the snapshot to its row count and the sha256 of its sorted
//    sourceKeys, and seed:finishRecords refuses any other key list.
// It refuses to run while CONVEX_DEPLOY_KEY is set or when the deployment is not a local one
// (anonymous: or local:). It prints counts only, never record contents.
// The shared checks and seed calls live in scripts/seed-core.mjs, which scripts/seed-prod.mjs
// uses too.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkSharedKeys,
  convexRunner,
  cornerSlugs,
  cornersToSeed,
  fail,
  loadCorner,
  parseSeedArgs,
  ROOT,
  seedCorner,
} from "./seed-core.mjs";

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

function localRunner(deployment) {
  // Pin the child to the checked deployment and drop anything that could point it elsewhere.
  const env = { ...process.env, CONVEX_DEPLOYMENT: deployment };
  delete env.CONVEX_DEPLOY_KEY;
  delete env.CONVEX_SELF_HOSTED_URL;
  delete env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  return convexRunner({ env, explain: (err) => String(err.stderr || err.message).trim() });
}

function main() {
  const opts = parseSeedArgs(process.argv.slice(2));
  const deployment = opts.dryRun ? undefined : localDeployment();

  const slugs = cornerSlugs(opts.dataDir);

  // Check every file before sending anything.
  const checked = slugs.map((slug) => loadCorner(slug, opts));
  checkSharedKeys(checked);
  const corners = cornersToSeed(checked, opts);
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

  const run = localRunner(deployment);
  console.log(`seeding ${deployment}`);
  for (const c of corners) seedCorner(run, c, opts);
  // Every corner's centre into the nearest-corner index (convex/geo.ts); idempotent.
  const geo = run("geo:indexCorners", {});
  console.log(`nearest-corner index: ${geo.written} written, ${geo.kept} kept`);
}

try {
  main();
} catch (err) {
  console.error(`seed: ${err.message}`);
  process.exit(1);
}

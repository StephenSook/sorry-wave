// Seeds the four corners and their crash records into a PRODUCTION Convex deployment.
// Usage: npm run seed:prod -- --deployment NAME [--dry-run] [--data-dir DIR] [--private-dir DIR]
//        [--corner SLUG] [--discard-refresh]
// --corner sends one corner only; every file is still checked.
// with CONVEX_DEPLOY_KEY set in the shell (never in a file) to that deployment's production key.
//
// 1. Refuses unless --deployment names a deployment and, for a real run, CONVEX_DEPLOY_KEY is a
//    production key ("prod:NAME|...") for exactly that deployment. A dry run needs no key, but
//    checks one that is set. Nothing of the key is ever printed, logged or written.
// 2. Reads every corner the way scripts/seed.mjs does (scripts/seed-core.mjs), and refuses
//    unless data/corners holds a file for exactly the corners in data/record-checks.mjs (no
//    unknown one, none missing). NYC and Chicago rows are committed; Georgia rows come only from <private-dir>/baked/<slug>/records.json,
//    outside the repo. It refuses before any call when a Georgia manifest says its rows are in
//    the repo, when a private file is missing, when the number of records files under
//    <private-dir>/baked differs from the number of Georgia manifests, when any file's sha256
//    or row count differs from its manifest, when any row fails the shared checks, or when two
//    files share a sourceKey of one source.
// 3. Prints counts only: per corner its source, rows and batches. Never rows, coordinates or
//    source keys. With --dry-run it stops there and runs no `npx convex run` at all.
// 4. Otherwise calls seed:upsertCorner, seed:upsertRecords and seed:finishRecords for each
//    corner through `npx convex run`, with CONVEX_DEPLOY_KEY in the child's environment and
//    CONVEX_DEPLOYMENT removed. The Convex CLI then acts on the key's deployment only:
//    node_modules/convex/docs/production/multiple-deployments.mdx ("Once that env var is set,
//    subsequent `npx convex` commands run against that deployment only") and
//    node_modules/convex/docs/cli/overview.mdx ("If the CONVEX_DEPLOY_KEY environment variable
//    is set ... then it is the deployment associated with that key"). In the CLI source
//    (dist/esm/cli/lib/deploymentSelection.js, getDeploymentSelectionFromEnv) the key is read
//    before CONVEX_DEPLOYMENT. Every call is idempotent, as in scripts/seed.mjs.
// Georgia rows are shown on the site only while the deployment's SW_GDOT_PUBLIC is exactly "1"
// (convex/corners.ts); this script does not set it.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SOURCES } from "../data/record-checks.mjs";
import {
  batches,
  checkSharedKeys,
  convexRunner,
  cornerSlugs,
  cornersToSeed,
  fail,
  loadCorner,
  parseSeedArgs,
  readJson,
  seedCorner,
} from "./seed-core.mjs";

/** A Convex cloud deployment name, like moonlit-salmon-276. */
const DEPLOYMENT_NAME = /^[a-z]+-[a-z]+-[0-9]+$/;

/** Seed calls whose arguments hold rows; their error text is never shown, as it may echo them. */
const ROW_CALLS = new Set(["seed:upsertRecords", "seed:finishRecords"]);

/**
 * The production deploy key for `deployment`, or undefined on a dry run with no key set. Every
 * refusal names the problem without repeating any part of the key.
 */
function productionKey(deployment, dryRun) {
  const key = process.env.CONVEX_DEPLOY_KEY;
  if (!key) {
    if (dryRun) return undefined;
    fail(
      "CONVEX_DEPLOY_KEY is not set; set the production deploy key in your shell (never in a " +
        "file), or pass --dry-run",
    );
  }
  const bar = key.indexOf("|");
  if (!key.startsWith("prod:") || bar === -1 || bar === key.length - 1) {
    fail(
      "CONVEX_DEPLOY_KEY is not a production deploy key (prod:NAME, a bar, then the secret); " +
        "refusing to seed",
    );
  }
  if (key.slice(0, bar) !== `prod:${deployment}`) {
    fail(`CONVEX_DEPLOY_KEY is for a different deployment than ${deployment}; refusing to seed`);
  }
  return key;
}

/** How many <privateDir>/baked/<folder>/records.json files exist. */
function privateRecordFiles(privateDir) {
  const baked = join(privateDir, "baked");
  if (!existsSync(baked)) return 0;
  return readdirSync(baked, { withFileTypes: true }).filter(
    (d) => d.isDirectory() && existsSync(join(baked, d.name, "records.json")),
  ).length;
}

/** The runner for production: the key in, CONVEX_DEPLOYMENT out, and no secret in any message. */
function productionRunner(key, corners) {
  const env = { ...process.env, CONVEX_DEPLOY_KEY: key };
  delete env.CONVEX_DEPLOYMENT;
  delete env.CONVEX_SELF_HOSTED_URL;
  delete env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  const secrets = [
    key,
    key.slice(key.indexOf("|") + 1),
    ...corners
      .filter((c) => SOURCES[c.slug] === "gdot")
      .flatMap((c) => c.records.map((r) => r.sourceKey)),
  ]
    .filter((s) => typeof s === "string" && s.length > 0)
    .sort((a, b) => b.length - a.length);
  const redact = (text) => secrets.reduce((t, s) => t.split(s).join("[redacted]"), text);
  const status = (err) => `exit status ${err.status ?? err.code ?? "unknown"}`;
  return convexRunner({
    env,
    redact,
    explain: (err, fn) =>
      ROW_CALLS.has(fn)
        ? `${status(err)}; the Convex error text is not shown because it can repeat row contents`
        : String(err.stderr ?? "").trim() || status(err),
    unparsed: () => "(output not shown)",
  });
}

function main() {
  const opts = parseSeedArgs(process.argv.slice(2), { withDeployment: true });
  if (opts.deployment === undefined) {
    fail("--deployment NAME is required, e.g. --deployment moonlit-salmon-276");
  }
  if (!DEPLOYMENT_NAME.test(opts.deployment)) {
    fail(`"${opts.deployment}" is not a Convex deployment name like moonlit-salmon-276`);
  }
  const key = productionKey(opts.deployment, opts.dryRun);

  // Exactly the corners in SOURCES, or it refuses (scripts/seed-core.mjs).
  const slugs = cornerSlugs(opts.dataDir);
  const georgia = slugs.filter((slug) => SOURCES[slug] === "gdot");
  for (const slug of georgia) {
    const manifest = readJson(join(opts.dataDir, "snapshots", slug, "manifest.json"));
    if (manifest.records_in_repo !== false) {
      fail(`${slug}: the manifest says its rows are in the repo; Georgia rows never are`);
    }
  }

  // Check every file before sending anything.
  const corners = slugs.map((slug) => loadCorner(slug, opts));
  for (const c of corners) {
    if (c.records === undefined) {
      fail(`${c.slug}: private records file not found at ${c.file}; refusing to seed production`);
    }
  }
  const found = privateRecordFiles(opts.privateDir);
  if (found !== georgia.length) {
    fail(
      `the private folder holds ${found} records files under baked/, the Georgia manifests ` +
        `name ${georgia.length}; refusing to seed`,
    );
  }
  checkSharedKeys(corners);
  const sending = cornersToSeed(corners, opts);

  console.log(`target: ${opts.deployment} (production)`);
  for (const c of sending) {
    const n = batches(c.records).length;
    console.log(
      `${c.slug}: ${SOURCES[c.slug]} ${c.records.length} rows, ${n} ${n === 1 ? "batch" : "batches"}`,
    );
  }
  if (opts.dryRun) {
    if (key === undefined) console.log("CONVEX_DEPLOY_KEY is not set; a real run needs it");
    console.log("dry run: nothing was sent to Convex");
    return;
  }

  const run = productionRunner(key, corners);
  console.log(`seeding ${opts.deployment}`);
  // Accepted: each corner is all or nothing, but the four are not one unit. A failure partway
  // exits non-zero with the corners before it on the new snapshot and the rest on the old one,
  // each consistent with its own records. Running the seed again completes it, and the corners
  // already done write nothing (convex/seed.ts).
  for (const c of sending) seedCorner(run, c, opts);
}

try {
  main();
} catch (err) {
  console.error(`seed:prod: ${err.message}`);
  process.exit(1);
}

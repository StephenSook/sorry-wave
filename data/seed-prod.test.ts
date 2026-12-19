// Tests for scripts/seed-prod.mjs. None of these reach a Convex deployment: refused runs stop
// before the first `npx convex run`, dry runs make none, and the rest run against a fake `npx`
// that records each call and answers like the seed mutations would. Every Georgia records file
// here is SYNTHETIC; real Georgia rows never enter the repo. Every deploy key here is FAKE and
// is built at run time, so no key-shaped string sits in this file.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { keyListText } from "./record-checks.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SEED_PROD = join(ROOT, "scripts", "seed-prod.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "sorry-wave-seed-prod-"));

const DEPLOYMENT = ["moonlit", "salmon", "276"].join("-");
const GEORGIA = ["ga-chastain-frey", "ga-frey-skipspann"] as const;

/** The part of a FAKE deploy key after the bar. Long enough to look real; never a real key. */
const FAKE_SECRET = ["FAKE", "secret", "for", "tests", "only", "0123456789"].join("+");
/** A FAKE deploy key of the given kind, e.g. fakeKey("prod", DEPLOYMENT). */
const fakeKey = (kind: string, name: string) => `${kind}:${name}|${FAKE_SECRET}`;

/** Runs seed-prod with a clean environment: no deploy key and no deployment unless given. */
function runSeedProd(args: string[], env: Record<string, string> = {}) {
  const base = { ...process.env };
  delete base.CONVEX_DEPLOY_KEY;
  delete base.CONVEX_DEPLOYMENT;
  delete base.SORRY_WAVE_PRIVATE_DIR;
  const r = spawnSync(process.execPath, [SEED_PROD, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...base, ...env },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: `${r.stdout}${r.stderr}` };
}

/** One SYNTHETIC Georgia dots row, not GDOT data. */
const syntheticRow = (slug: string, n: number) => ({
  sourceKey: `synthetic-${slug}-${n}`,
  date: "2025-01-15T12:00:00Z",
  x: n,
  y: -n,
  collisionType: "SYNTHETIC",
  vehicles: [] as object[],
  pedBike: null,
});

/**
 * A private folder holding SYNTHETIC records files for both Georgia corners, and a copy of the
 * data folder whose Georgia manifests match them. Chastain gets 3 rows, Skip Spann 2.
 */
function syntheticGeorgia() {
  const priv = tmp();
  const data = tmp();
  cpSync(join(ROOT, "data", "corners"), join(data, "corners"), { recursive: true });
  cpSync(join(ROOT, "data", "snapshots"), join(data, "snapshots"), { recursive: true });
  const rows: Record<string, object[]> = {};
  GEORGIA.forEach((slug, i) => {
    rows[slug] = Array.from({ length: 3 - i }, (_, n) => syntheticRow(slug, n + 1));
    mkdirSync(join(priv, "baked", slug), { recursive: true });
    const bytes = JSON.stringify(rows[slug]);
    writeFileSync(join(priv, "baked", slug, "records.json"), bytes);
    const file = join(data, "snapshots", slug, "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(file, JSON.stringify({ ...m, sha256, row_count: rows[slug].length }));
  });
  // A file that is not a corner's records sits in the private folder too, as it does for real.
  writeFileSync(join(priv, "baked", "flags.json"), "{}");
  return { priv, data, rows, args: ["--data-dir", data, "--private-dir", priv] };
}

type Call = {
  fn: string;
  args: Record<string, unknown>;
  keyKind: string | null;
  keyName: string | null;
  hasDeployment: boolean;
};

/**
 * A folder holding a fake `npx`. Each `npx convex run <fn> <json>` is appended to log.jsonl with
 * the kind and name of the deploy key it saw (never the part after the bar) and whether
 * CONVEX_DEPLOYMENT reached it. With failOn set, that function prints the whole key it was given
 * to stderr and exits 1, so a test can check the key is never repeated.
 */
function fakeConvex(failOn?: string) {
  const dir = tmp();
  const log = join(dir, "log.jsonl");
  writeFileSync(
    join(dir, "fake-convex.mjs"),
    `import { appendFileSync } from "node:fs";
const [fn, json] = process.argv.slice(4);
const args = JSON.parse(json);
const key = process.env.CONVEX_DEPLOY_KEY ?? "";
const head = key.includes("|") ? key.slice(0, key.indexOf("|")) : "";
appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  fn,
  args,
  keyKind: head ? head.split(":")[0] : null,
  keyName: head ? head.split(":")[1] : null,
  hasDeployment: process.env.CONVEX_DEPLOYMENT !== undefined,
}) + "\\n");
if (fn === ${JSON.stringify(failOn ?? null)}) {
  const keys = (args.records ?? []).map((r) => r.sourceKey).concat(args.sourceKeys ?? []);
  process.stderr.write("deploy key " + key + " secret " + key.split("|")[1] + " rows " + keys.join(","));
  process.exit(1);
}
const answers = {
  "seed:upsertCorner": { cornerId: "fake", change: "inserted" },
  "seed:upsertRecords": { inserted: args.records?.length ?? 0, updated: 0, unchanged: 0 },
  "seed:finishRecords": {
    removed: 0,
    revealed: args.sourceKeys?.length ?? 0,
    active: args.sourceKeys?.length ?? 0,
    corner: "unchanged",
  },
};
process.stdout.write(JSON.stringify(answers[fn]));
`,
  );
  const npx = join(dir, "npx");
  writeFileSync(
    npx,
    `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "fake-convex.mjs")}" "$@"\n`,
  );
  chmodSync(npx, 0o755);
  // CONVEX_DEPLOYMENT is set on purpose: seed-prod must not pass it to the child.
  const env = { PATH: `${dir}:${process.env.PATH ?? ""}`, CONVEX_DEPLOYMENT: "dev:some-dev-1" };
  const calls = (): Call[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Call)
      : [];
  return { env, calls };
}

/** Asserts a run said nothing of the key or of any SYNTHETIC Georgia row. */
function expectNothingSecret(out: string) {
  expect(out).not.toContain(FAKE_SECRET);
  expect(out).not.toContain(FAKE_SECRET.slice(0, 12));
  expect(out).not.toContain("|");
  expect(out).not.toContain("synthetic-ga-");
  expect(out).not.toContain("2025-01-15");
}

describe("scripts/seed-prod.mjs refuses before any call", () => {
  it("refuses without --deployment", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const r = runSeedProd(g.args, {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--deployment");
    expect(fake.calls()).toEqual([]);
    expectNothingSecret(r.out);
  });

  it("refuses a deployment name that is not a Convex name", () => {
    const g = syntheticGeorgia();
    for (const name of ["prod", "Moonlit-Salmon-276", "moonlit-salmon", "a;b-c-1", "--dry-run"]) {
      const r = runSeedProd(["--deployment", name, "--dry-run", ...g.args]);
      expect(r.status, name).toBe(1);
    }
  });

  it("refuses an unknown argument", () => {
    const r = runSeedProd(["--deployment", DEPLOYMENT, "--dry-run", "--prod"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('unknown argument "--prod"');
  });

  it("refuses --corner with no slug, or with one that is not a corner", () => {
    const g = syntheticGeorgia();
    const none = runSeedProd(["--deployment", DEPLOYMENT, "--dry-run", ...g.args, "--corner"]);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("--corner needs a corner slug");
    const args = ["--deployment", DEPLOYMENT, "--dry-run", ...g.args, "--corner", "ga-nowhere"];
    const wrong = runSeedProd(args);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('--corner "ga-nowhere" is not one of chi-halsted-roosevelt');
  });

  it("refuses a real run with no CONVEX_DEPLOY_KEY", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], fake.env);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("CONVEX_DEPLOY_KEY is not set");
    expect(fake.calls()).toEqual([]);
  });

  it.each([
    ["a dev key", () => fakeKey("dev", DEPLOYMENT)],
    ["a preview key", () => fakeKey("preview", DEPLOYMENT)],
    ["a key with no prod: prefix", () => `${DEPLOYMENT}|${FAKE_SECRET}`],
    ["a prod: key with nothing after the bar", () => `prod:${DEPLOYMENT}|`],
    ["a prod: key with no bar", () => `prod:${DEPLOYMENT}`],
  ])("refuses %s, without printing any of it", (_, key) => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: key(),
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("not a production deploy key");
      expectNothingSecret(r.out);
    }
    expect(fake.calls()).toEqual([]);
  });

  it("refuses a prod key for a different deployment than --deployment", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const other = ["happy", "otter", "123"].join("-");
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: fakeKey("prod", other),
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`is for a different deployment than ${DEPLOYMENT}`);
      expect(r.out).not.toContain(other);
      expectNothingSecret(r.out);
    }
    expect(fake.calls()).toEqual([]);
  });

  it("refuses when a private Georgia file is missing", () => {
    const g = syntheticGeorgia();
    rmSync(join(g.priv, "baked", "ga-frey-skipspann", "records.json"));
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ga-frey-skipspann: private records file not found at .+; refusing/);
    expect(fake.calls()).toEqual([]);
  });

  // A data folder missing a corner file once seeded the other three and exited 0.
  it.each(["nyc-atlantic-flatbush", "chi-halsted-roosevelt", ...GEORGIA])(
    "refuses a data folder with no corner file for %s, dry run or not",
    (slug) => {
      const g = syntheticGeorgia();
      rmSync(join(g.data, "corners", `${slug}.json`));
      const fake = fakeConvex();
      for (const extra of [[], ["--dry-run"]]) {
        const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
          ...fake.env,
          CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
        });
        expect(r.status, r.out).toBe(1);
        expect(r.stderr).toContain(`${slug}: no corner file at `);
        expect(r.stdout).not.toContain("dry run: nothing was sent to Convex");
      }
      expect(fake.calls()).toEqual([]);
    },
  );

  it("refuses a corner file that is not one of the four corners", () => {
    const g = syntheticGeorgia();
    writeFileSync(join(g.data, "corners", "ga-somewhere-else.json"), "{}");
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ga-somewhere-else: not one of the corners");
    expect(fake.calls()).toEqual([]);
  });

  it("refuses when the private folder holds more records files than Georgia manifests", () => {
    const g = syntheticGeorgia();
    mkdirSync(join(g.priv, "baked", "ga-somewhere-else"));
    writeFileSync(join(g.priv, "baked", "ga-somewhere-else", "records.json"), "[]");
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(
      "the private folder holds 3 records files under baked/, the Georgia manifests name 2",
    );
    expect(fake.calls()).toEqual([]);
  });

  it("refuses when a private file's sha256 differs from its manifest", () => {
    const g = syntheticGeorgia();
    const file = join(g.priv, "baked", "ga-chastain-frey", "records.json");
    writeFileSync(file, JSON.stringify([...g.rows["ga-chastain-frey"]].reverse()));
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(
      /ga-chastain-frey: records\.json has sha256 [0-9a-f]{64}, the manifest/,
    );
    expect(fake.calls()).toEqual([]);
  });

  it("refuses when a manifest's row_count differs from its file", () => {
    const g = syntheticGeorgia();
    const file = join(g.data, "snapshots", "ga-frey-skipspann", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...m, row_count: m.row_count + 1 }));
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ga-frey-skipspann: records.json holds 2 rows, manifest says 3");
    expect(fake.calls()).toEqual([]);
  });

  it("refuses a row that fails the shared checks", () => {
    const g = syntheticGeorgia();
    const bad = g.rows["ga-chastain-frey"].map((r, i) => (i === 1 ? { ...r, x: "near" } : r));
    const bytes = JSON.stringify(bad);
    writeFileSync(join(g.priv, "baked", "ga-chastain-frey", "records.json"), bytes);
    const file = join(g.data, "snapshots", "ga-chastain-frey", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(file, JSON.stringify({ ...m, sha256 }));
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ga-chastain-frey: row 2 of records.json has a bad position");
    expect(fake.calls()).toEqual([]);
    expectNothingSecret(r.out);
  });

  it("refuses two corner files that share a sourceKey of one source, dry run or not", () => {
    const g = syntheticGeorgia();
    // SYNTHETIC: Skip Spann's second row reuses a Chastain key. Each file passes on its own.
    const shared = g.rows["ga-chastain-frey"][0] as { sourceKey: string };
    const rows = g.rows["ga-frey-skipspann"].map((r, i) =>
      i === 1 ? { ...r, sourceKey: shared.sourceKey } : r,
    );
    const bytes = JSON.stringify(rows);
    writeFileSync(join(g.priv, "baked", "ga-frey-skipspann", "records.json"), bytes);
    const file = join(g.data, "snapshots", "ga-frey-skipspann", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(
      file,
      JSON.stringify({ ...m, sha256: createHash("sha256").update(bytes).digest("hex") }),
    );
    const fake = fakeConvex();
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
      });
      expect(r.status, r.out).toBe(1);
      expect(r.stderr).toContain(
        "ga-chastain-frey and ga-frey-skipspann share 1 gdot sourceKey(s); refusing to seed",
      );
      expect(r.stdout).not.toContain("dry run: nothing was sent to Convex");
      expectNothingSecret(r.out);
    }
    expect(fake.calls()).toEqual([]);
  });

  it("refuses a Georgia row that carries a vehicle, dry run or not", () => {
    const g = syntheticGeorgia();
    const slug = "ga-chastain-frey";
    const legId = JSON.parse(readFileSync(join(g.data, "corners", `${slug}.json`), "utf8")).legs[0]
      .legId;
    // SYNTHETIC: a vehicle placed on a real leg, which would give the row a movement.
    const bad = g.rows[slug].map((r, i) =>
      i === 0 ? { ...r, vehicles: [{ leg: legId, maneuver: "LEFT" }] } : r,
    );
    const bytes = JSON.stringify(bad);
    writeFileSync(join(g.priv, "baked", slug, "records.json"), bytes);
    const file = join(g.data, "snapshots", slug, "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(
      file,
      JSON.stringify({ ...m, sha256: createHash("sha256").update(bytes).digest("hex") }),
    );
    const fake = fakeConvex();
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
      });
      expect(r.status, r.out).toBe(1);
      expect(r.stderr).toContain(
        `${slug}: row 1 of records.json carries a vehicle or a movementKey, but Georgia (gdot) rows never have a movement`,
      );
    }
    expect(fake.calls()).toEqual([]);
  });

  // Corner metadata seed:upsertCorner refuses, planted in a copy of the data folder (SYNTHETIC
  // values). The dry run once passed every one of these, and a real run then failed at Convex.
  type Json = Record<string, unknown>;
  it.each([
    [
      "a window that ends before it starts",
      "nyc-atlantic-flatbush",
      "manifest",
      (m: Json) => ({ ...m, window_end: "2012-07-02" }),
      "windowStart is after windowEnd",
    ],
    [
      "a window day in words",
      "chi-halsted-roosevelt",
      "manifest",
      (m: Json) => ({ ...m, window_start: "29 Aug 2015" }),
      "windowStart and windowEnd must be YYYY-MM-DD",
    ],
    [
      "a window day the calendar does not have",
      "nyc-atlantic-flatbush",
      "manifest",
      (m: Json) => ({ ...m, window_start: "2026-02-31" }),
      "windowStart and windowEnd must be YYYY-MM-DD days the calendar has",
    ],
    [
      "a radius of zero",
      "ga-chastain-frey",
      "manifest",
      (m: Json) => ({ ...m, radius_m: 0 }),
      "radiusM must be a positive whole number of meters",
    ],
    [
      "a radius that is not whole",
      "chi-halsted-roosevelt",
      "manifest",
      (m: Json) => ({ ...m, radius_m: 40.5 }),
      "radiusM must be a positive whole number of meters",
    ],
    [
      "a retrieved_at with no time",
      "ga-frey-skipspann",
      "manifest",
      (m: Json) => ({ ...m, retrieved_at: "2026-12-16" }),
      "retrievedAt must be a UTC time to the second",
    ],
    [
      "an empty city",
      "nyc-atlantic-flatbush",
      "corner",
      (c: Json) => ({ ...c, city: "" }),
      "city must be non-empty text",
    ],
    [
      "two legs with one legId",
      "chi-halsted-roosevelt",
      "corner",
      (c: Json) => {
        const legs = c.legs as Json[];
        return { ...c, legs: [legs[0], { ...legs[1], legId: legs[0].legId }, ...legs.slice(2)] };
      },
      "legs must have distinct, non-empty legIds",
    ],
  ])("refuses %s, dry run or not", (_, slug, which, change, reason) => {
    const g = syntheticGeorgia();
    const file =
      which === "manifest"
        ? join(g.data, "snapshots", slug, "manifest.json")
        : join(g.data, "corners", `${slug}.json`);
    writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, "utf8")))));
    const fake = fakeConvex();
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...extra, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
      });
      expect(r.status, r.out).toBe(1);
      expect(r.stderr).toContain(`${slug}: ${reason}`);
      expect(r.stderr).toContain("refusing to seed");
      expect(r.stdout).not.toContain("dry run: nothing was sent to Convex");
    }
    expect(fake.calls()).toEqual([]);
  });

  it("refuses a Georgia manifest that says its rows are in the repo", () => {
    const g = syntheticGeorgia();
    const file = join(g.data, "snapshots", "ga-chastain-frey", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...m, records_in_repo: true }));
    const r = runSeedProd(["--deployment", DEPLOYMENT, "--dry-run", ...g.args]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ga-chastain-frey: the manifest says its rows are in the repo");
  });

  it("refuses a private folder inside the repo", () => {
    const r = runSeedProd([
      "--deployment",
      DEPLOYMENT,
      "--dry-run",
      "--private-dir",
      join(ROOT, "data"),
    ]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("is inside the repo; keep Georgia rows outside it");
  });
});

describe("scripts/seed-prod.mjs dry run", () => {
  it("checks every file, prints counts only and makes no call, with no key set", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, "--dry-run", ...g.args], fake.env);
    expect(r.status, r.out).toBe(0);
    expect(fake.calls()).toEqual([]);
    expect(r.stdout).toContain(`target: ${DEPLOYMENT}`);
    expect(r.stdout).toContain("chi-halsted-roosevelt: chicago 384 rows, 1 batch");
    expect(r.stdout).toContain("ga-chastain-frey: gdot 3 rows, 1 batch");
    expect(r.stdout).toContain("ga-frey-skipspann: gdot 2 rows, 1 batch");
    expect(r.stdout).toContain("nyc-atlantic-flatbush: nyc 674 rows, 2 batches");
    expect(r.stdout).toContain("dry run: nothing was sent to Convex");
    expect(r.stdout).toContain("CONVEX_DEPLOY_KEY is not set");
    expectNothingSecret(r.out);
  });

  it("checks a matching key and still makes no call", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, "--dry-run", ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status, r.out).toBe(0);
    expect(fake.calls()).toEqual([]);
    expect(r.stdout).toContain("dry run: nothing was sent to Convex");
    expect(r.stdout).not.toContain("CONVEX_DEPLOY_KEY is not set");
    expectNothingSecret(r.out);
  });
});

describe("scripts/seed-prod.mjs real run (fake npx)", () => {
  it("seeds every corner through the key's deployment, with CONVEX_DEPLOYMENT removed", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
      ...fake.env,
      CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
    });
    expect(r.status, r.out).toBe(0);
    const calls = fake.calls();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect([call.keyKind, call.keyName, call.hasDeployment]).toEqual(["prod", DEPLOYMENT, false]);
    }
    for (const slug of GEORGIA) {
      const sent = calls
        .filter((c) => c.fn === "seed:upsertRecords" && c.args.slug === slug)
        .flatMap((c) => c.args.records as object[]);
      expect(sent).toEqual(g.rows[slug]);
      const corner = calls.find((c) => c.fn === "seed:upsertCorner" && c.args.slug === slug);
      // The seed passes the manifest's own retrieval time, never a time of its own.
      const manifest = JSON.parse(
        readFileSync(join(g.data, "snapshots", slug, "manifest.json"), "utf8"),
      ) as { retrieved_at: string };
      expect(corner?.args.retrievedAt).toBe(manifest.retrieved_at);
      expect(manifest.retrieved_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(corner?.args.createOnly).toBeUndefined();
      // The snapshot is bound to exactly the keys finishRecords is then given.
      const keys = g.rows[slug].map((r) => (r as { sourceKey: string }).sourceKey);
      expect(corner?.args.rowCount).toBe(keys.length);
      expect(corner?.args.keysSha256).toBe(
        createHash("sha256").update(keyListText(keys)).digest("hex"),
      );
      const finish = calls.find((c) => c.fn === "seed:finishRecords" && c.args.slug === slug);
      expect(finish?.args.sourceKeys).toEqual(keys);
    }
    expect(r.stdout).toContain("ga-chastain-frey: corner inserted; records 3 inserted");
    expectNothingSecret(r.out);
  });

  it("sends only the corner --corner names, and still checks every file", () => {
    const g = syntheticGeorgia();
    const fake = fakeConvex();
    const env = { ...fake.env, CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT) };
    const args = ["--deployment", DEPLOYMENT, ...g.args, "--corner", "ga-chastain-frey"];
    const r = runSeedProd(args, env);
    expect(r.status, r.out).toBe(0);
    expect(fake.calls().map((c) => [c.fn, c.args.slug])).toEqual([
      ["seed:upsertCorner", "ga-chastain-frey"],
      ["seed:upsertRecords", "ga-chastain-frey"],
      ["seed:finishRecords", "ga-chastain-frey"],
    ]);
    const before = fake.calls().length;
    writeFileSync(join(g.data, "snapshots", "chi-halsted-roosevelt", "records.json"), "[]");
    const bad = runSeedProd(args, env);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("chi-halsted-roosevelt");
    expect(fake.calls()).toHaveLength(before);
  });

  it.each(["seed:upsertCorner", "seed:upsertRecords", "seed:finishRecords"])(
    "never repeats the key, its secret or a Georgia source key when %s fails",
    (fn) => {
      const g = syntheticGeorgia();
      const fake = fakeConvex(fn);
      const r = runSeedProd(["--deployment", DEPLOYMENT, ...g.args], {
        ...fake.env,
        CONVEX_DEPLOY_KEY: fakeKey("prod", DEPLOYMENT),
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${fn} failed`);
      expect(fake.calls().length).toBeGreaterThan(0);
      expectNothingSecret(r.out);
      if (fn === "seed:upsertCorner") {
        // A call without rows shows the CLI's error text, with the key cut out.
        expect(r.stderr).toContain("deploy key [redacted] secret [redacted]");
      } else {
        // A call with rows shows none of the CLI's error text, since it can repeat rows.
        expect(r.stderr).not.toContain("deploy key");
        expect(r.stderr).toContain("the Convex error text is not shown");
      }
    },
  );
});

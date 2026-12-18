// Tests for scripts/seed.mjs. None of these reach a Convex deployment: the dry run stops after
// checking the files, some runs are refused before the first `npx convex run`, and the rest
// run against a fake `npx` that records each call and answers like the seed mutations would.
// The only Georgia records files here are SYNTHETIC; real Georgia rows never enter the repo.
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

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SEED = join(ROOT, "scripts", "seed.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "sorry-wave-seed-"));

type Manifest = { row_count: number; sha256: string; records_in_repo: boolean };
const manifest = (slug: string): Manifest =>
  JSON.parse(readFileSync(join(ROOT, "data", "snapshots", slug, "manifest.json"), "utf8"));

/** Runs the seed with a clean environment: no deploy key and no deployment unless given. */
function runSeed(args: string[], env: Record<string, string> = {}) {
  const base = { ...process.env };
  delete base.CONVEX_DEPLOY_KEY;
  delete base.CONVEX_DEPLOYMENT;
  delete base.SORRY_WAVE_PRIVATE_DIR;
  const r = spawnSync(process.execPath, [SEED, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...base, ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A copy of data/corners and data/snapshots that a test may change. */
function copyOfData() {
  const dir = tmp();
  cpSync(join(ROOT, "data", "corners"), join(dir, "corners"), { recursive: true });
  cpSync(join(ROOT, "data", "snapshots"), join(dir, "snapshots"), { recursive: true });
  return dir;
}

type Call = { fn: string; args: Record<string, unknown> };

/**
 * A folder holding a fake `npx`. Each `npx convex run <fn> <json>` is appended to log.jsonl and
 * answered with a plausible result, so the seed runs end to end without any Convex backend.
 */
function fakeConvex() {
  const dir = tmp();
  const log = join(dir, "log.jsonl");
  writeFileSync(
    join(dir, "fake-convex.mjs"),
    `import { appendFileSync } from "node:fs";
const [fn, json] = process.argv.slice(4);
const args = JSON.parse(json);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ fn, args }) + "\\n");
const answers = {
  "seed:upsertCorner": { cornerId: "fake", change: args.createOnly ? "skipped" : "unchanged" },
  "seed:upsertRecords": { inserted: 0, updated: 0, unchanged: args.records?.length ?? 0 },
  "seed:finishRecords": {
    removed: 0,
    revealed: 0,
    active: args.sourceKeys?.length ?? 0,
    corner: "unchanged",
  },
  "geo:indexCorners": { written: 0, kept: 4 },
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
  const env = {
    PATH: `${dir}:${process.env.PATH ?? ""}`,
    CONVEX_DEPLOYMENT: "anonymous:seed-test",
  };
  const calls = (): Call[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Call)
      : [];
  return { env, calls };
}

/**
 * A private folder holding one SYNTHETIC Georgia records file, and a copy of the data folder
 * whose manifest for that corner matches it. The rows are invented, not GDOT data.
 */
function syntheticGeorgia(slug: string, rows: object[]) {
  const priv = tmp();
  mkdirSync(join(priv, "baked", slug), { recursive: true });
  const bytes = JSON.stringify(rows);
  writeFileSync(join(priv, "baked", slug, "records.json"), bytes);
  const data = copyOfData();
  const file = join(data, "snapshots", slug, "manifest.json");
  const m = JSON.parse(readFileSync(file, "utf8"));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(file, JSON.stringify({ ...m, sha256, row_count: rows.length }));
  return { priv, data };
}

/**
 * A copy of the data folder whose Chicago records.json has its first row broken by `change`,
 * with the manifest's sha256 updated to match. The broken row is a deliberately damaged copy of
 * a committed Chicago row and stays in the temporary folder.
 */
function chicagoWithBrokenFirstRow(change: Record<string, unknown>) {
  const data = copyOfData();
  const dir = join(data, "snapshots", "chi-halsted-roosevelt");
  const rows = JSON.parse(readFileSync(join(dir, "records.json"), "utf8"));
  rows[0] = { ...rows[0], ...change };
  const bytes = JSON.stringify(rows);
  writeFileSync(join(dir, "records.json"), bytes);
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...m, sha256 }));
  return data;
}

/** One SYNTHETIC Georgia dots row, not GDOT data. */
const syntheticRow = (n: number) => ({
  sourceKey: `synthetic-ga-${n}`,
  date: "2025-01-15T12:00:00Z",
  x: n,
  y: -n,
  collisionType: "SYNTHETIC",
  vehicles: [] as object[],
  pedBike: null,
});

describe("scripts/seed.mjs", () => {
  it("checks every committed snapshot against its manifest and counts its rows", () => {
    const r = runSeed(["--dry-run", "--private-dir", tmp()]);
    expect(r.status, r.out).toBe(0);
    for (const slug of ["nyc-atlantic-flatbush", "chi-halsted-roosevelt"]) {
      const m = manifest(slug);
      expect(m.records_in_repo).toBe(true);
      expect(r.out).toContain(`${slug}: ${m.row_count} records, sha256 matches the manifest`);
    }
    // The committed counts, as data/README.md states them.
    expect(manifest("nyc-atlantic-flatbush").row_count).toBe(674);
    expect(manifest("chi-halsted-roosevelt").row_count).toBe(384);
    expect(r.out).toContain("dry run: nothing was sent to Convex");
  });

  it("says so when the private Georgia files are missing", () => {
    const r = runSeed(["--dry-run", "--private-dir", tmp()]);
    expect(r.status, r.out).toBe(0);
    for (const slug of ["ga-chastain-frey", "ga-frey-skipspann"]) {
      expect(manifest(slug).records_in_repo).toBe(false);
      expect(r.out).toMatch(
        new RegExp(
          `${slug}: private records file not found at .+; an existing corner and its rows ` +
            "are left as they are",
        ),
      );
    }
  });

  it("only creates a missing Georgia corner, and never updates one, without its private file", () => {
    const fake = fakeConvex();
    const r = runSeed(["--private-dir", tmp()], fake.env);
    expect(r.status, r.out).toBe(0);

    for (const slug of ["ga-chastain-frey", "ga-frey-skipspann"]) {
      const calls = fake.calls().filter((c) => c.args.slug === slug);
      expect(calls.map((c) => c.fn)).toEqual(["seed:upsertCorner"]);
      expect(calls[0].args.createOnly).toBe(true);
      // No records were read, so no key list is bound.
      expect(calls[0].args).not.toHaveProperty("rowCount");
      expect(calls[0].args).not.toHaveProperty("keysSha256");
      expect(r.out).toContain(`${slug}: corner left as it is; records skipped (no private file)`);
    }
    // Corners with their records are staged as usual.
    const chi = fake.calls().find((c) => c.args.slug === "chi-halsted-roosevelt");
    expect(chi?.args.createOnly).toBeUndefined();
  });

  it("refuses a committed snapshot whose sha256 differs from its manifest", () => {
    const data = copyOfData();
    const file = join(data, "snapshots", "chi-halsted-roosevelt", "records.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"REAR END"', '"REAR-END"'));
    const r = runSeed(["--dry-run", "--data-dir", data, "--private-dir", tmp()]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("chi-halsted-roosevelt: records.json has sha256");
    expect(r.out).toContain("refusing to seed");
    expect(r.out).not.toContain("dry run: nothing was sent to Convex");
  });

  it("refuses a private Georgia file whose sha256 differs from its manifest", () => {
    const priv = tmp();
    mkdirSync(join(priv, "baked", "ga-chastain-frey"), { recursive: true });
    // SYNTHETIC row, not GDOT data.
    const synthetic = [
      {
        sourceKey: "synthetic-ga-1",
        date: "2025-01-15T12:00:00Z",
        x: 1,
        y: -1,
        collisionType: "SYNTHETIC",
        vehicles: [],
        pedBike: null,
      },
    ];
    writeFileSync(
      join(priv, "baked", "ga-chastain-frey", "records.json"),
      JSON.stringify(synthetic),
    );
    const r = runSeed(["--dry-run", "--private-dir", priv]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("ga-chastain-frey: records.json has sha256");
    expect(r.out).toContain("refusing to seed");
  });

  it("refuses a manifest whose row count differs from the file", () => {
    const data = copyOfData();
    const file = join(data, "snapshots", "nyc-atlantic-flatbush", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...m, row_count: m.row_count + 1 }));
    const r = runSeed(["--dry-run", "--data-dir", data, "--private-dir", tmp()]);
    expect(r.status).toBe(1);
    expect(r.out).toContain(
      "nyc-atlantic-flatbush: records.json holds 674 rows, manifest says 675",
    );
  });

  it("refuses a data folder missing a corner file before anything is sent", () => {
    const data = copyOfData();
    rmSync(join(data, "corners", "nyc-atlantic-flatbush.json"));
    const fake = fakeConvex();
    const r = runSeed(["--data-dir", data, "--private-dir", tmp()], fake.env);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("nyc-atlantic-flatbush: no corner file at ");
    expect(fake.calls()).toEqual([]);
  });

  it("refuses two corner files that share a sourceKey of one source, before anything is sent", () => {
    // SYNTHETIC: both Georgia files hold the rows keyed synthetic-ga-2 and synthetic-ga-3.
    const { priv, data } = syntheticGeorgia("ga-chastain-frey", [
      syntheticRow(1),
      syntheticRow(2),
      syntheticRow(3),
    ]);
    const other = [syntheticRow(2), syntheticRow(3), syntheticRow(4)];
    const bytes = JSON.stringify(other);
    mkdirSync(join(priv, "baked", "ga-frey-skipspann"), { recursive: true });
    writeFileSync(join(priv, "baked", "ga-frey-skipspann", "records.json"), bytes);
    const file = join(data, "snapshots", "ga-frey-skipspann", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(file, JSON.stringify({ ...m, sha256, row_count: other.length }));
    const fake = fakeConvex();
    for (const extra of [[], ["--dry-run"]]) {
      const r = runSeed([...extra, "--data-dir", data, "--private-dir", priv], fake.env);
      expect(r.status, r.out).toBe(1);
      expect(r.out).toContain(
        "ga-chastain-frey and ga-frey-skipspann share 2 gdot sourceKey(s); refusing to seed",
      );
      expect(r.out).not.toContain("dry run: nothing was sent to Convex");
    }
    expect(fake.calls()).toEqual([]);
  });

  it("refuses corner metadata seed:upsertCorner would refuse, even in a dry run", () => {
    const data = copyOfData();
    const file = join(data, "snapshots", "chi-halsted-roosevelt", "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    // SYNTHETIC: a window that ends the day before it starts.
    writeFileSync(file, JSON.stringify({ ...m, window_end: "2015-08-28" }));
    const r = runSeed(["--dry-run", "--data-dir", data, "--private-dir", tmp()]);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(
      "chi-halsted-roosevelt: windowStart is after windowEnd; refusing to seed",
    );
    expect(r.out).not.toContain("dry run: nothing was sent to Convex");
  });

  it("refuses to run while CONVEX_DEPLOY_KEY is set", () => {
    const r = runSeed(["--private-dir", tmp()], { CONVEX_DEPLOY_KEY: "prod:not-a-real-key" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("CONVEX_DEPLOY_KEY is set");
    expect(r.out).not.toContain("not-a-real-key");
  });

  it("refuses a deployment that is not a local one", () => {
    const r = runSeed(["--private-dir", tmp()], { CONVEX_DEPLOYMENT: "prod:happy-otter-123" });
    expect(r.status).toBe(1);
    expect(r.out).toContain('"prod:happy-otter-123" is not a local deployment');
  });

  it("refuses an unknown flag", () => {
    const r = runSeed(["--dry-run", "--prod"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('unknown argument "--prod"');
  });

  it("runs end to end against the fake npx, sending every committed row", () => {
    const fake = fakeConvex();
    const r = runSeed(["--private-dir", tmp()], fake.env);
    expect(r.status, r.out).toBe(0);
    const sent = fake
      .calls()
      .filter((c) => c.fn === "seed:upsertRecords")
      .reduce((n, c) => n + (c.args.records as unknown[]).length, 0);
    expect(sent).toBe(674 + 384);
    // The nearest-corner index is filled once, after every corner is seeded.
    expect(fake.calls().filter((c) => c.fn === "geo:indexCorners")).toEqual([
      { fn: "geo:indexCorners", args: {} },
    ]);
    expect(fake.calls().at(-1)?.fn).toBe("geo:indexCorners");
    expect(r.out).toContain("nearest-corner index: 0 written, 4 kept");
    expect(r.out).toContain(
      "chi-halsted-roosevelt: corner unchanged; records 0 inserted, 0 updated, 384 unchanged; " +
        "0 shown, 0 removed; 384 active",
    );
  });

  // Every row is checked with the same rules seed:upsertRecords applies, before the first call,
  // so a bad row can no longer stop a seed after earlier batches were written.
  it.each([
    [
      "carries a vehicle or a movementKey, but Georgia (gdot) rows never have a movement",
      { vehicles: [{ leg: null, maneuver: "LEFT" }] },
    ],
    ["has a bad date", { date: "15 Jan 2025" }],
    ["has a bad position", { x: null }],
  ])("refuses a row that %s before anything is sent", (reason, change) => {
    const rows = [syntheticRow(1), syntheticRow(2), { ...syntheticRow(3), ...change }];
    const { priv, data } = syntheticGeorgia("ga-chastain-frey", rows);
    const fake = fakeConvex();
    const r = runSeed(["--data-dir", data, "--private-dir", priv], fake.env);

    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(`ga-chastain-frey: row 3 of records.json ${reason}; refusing to seed`);
    expect(fake.calls()).toEqual([]);
  });

  it("refuses a vehicle on a leg the corner does not have, even in a dry run", () => {
    const data = copyOfData();
    const file = join(data, "corners", "chi-halsted-roosevelt.json");
    const corner = JSON.parse(readFileSync(file, "utf8"));
    // Drop one leg from the corner, so committed rows that use it name an unknown leg.
    const dropped = corner.legs.at(-1).legId;
    writeFileSync(file, JSON.stringify({ ...corner, legs: corner.legs.slice(0, -1) }));
    const r = runSeed(["--dry-run", "--data-dir", data, "--private-dir", tmp()]);

    expect(r.status, r.out).toBe(1);
    expect(r.out).toMatch(
      new RegExp(`chi-halsted-roosevelt: row \\d+ of records.json names unknown leg "${dropped}"`),
    );
    expect(r.out).not.toContain("dry run: nothing was sent to Convex");
  });

  it("refuses a repeated sourceKey before anything is sent", () => {
    const { priv, data } = syntheticGeorgia("ga-chastain-frey", [syntheticRow(1), syntheticRow(1)]);
    const fake = fakeConvex();
    const r = runSeed(["--data-dir", data, "--private-dir", priv], fake.env);

    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("ga-chastain-frey: row 2 of records.json has a missing or repeated");
    expect(fake.calls()).toEqual([]);
  });

  // Vehicle shapes the mutation's argument validator refuses. Before the pre-check mirrored the
  // validator, these rows passed it and were sent, so the seed stopped partway instead.
  it.each([
    ["vehicles null", { vehicles: null }, "has vehicles that are not a list"],
    [
      "a vehicle missing maneuver",
      { vehicles: [{ leg: null }] },
      "has a vehicle with a missing or unknown maneuver",
    ],
    [
      "an unknown maneuver",
      { vehicles: [{ leg: null, maneuver: "DRIFTING" }] },
      "has a vehicle with a missing or unknown maneuver",
    ],
  ])("refuses a row with %s before anything is sent", (_name, change, reason) => {
    const data = chicagoWithBrokenFirstRow(change);
    const fake = fakeConvex();
    const r = runSeed(["--data-dir", data, "--private-dir", tmp()], fake.env);

    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(
      `chi-halsted-roosevelt: row 1 of records.json ${reason}; refusing to seed`,
    );
    expect(fake.calls()).toEqual([]);
  });
});

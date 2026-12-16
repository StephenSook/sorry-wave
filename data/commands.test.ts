import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

// Only test fixtures go in this directory. A failed command must leave them alone.
function missingInput(args: string[], missing: string, prepare: (dir: string) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "wave-input-"));
  try {
    prepare(cwd);
    const files = () => readdirSync(cwd, { recursive: true }).sort();
    const before = files();
    const result = spawnSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(missing);
    expect(result.stderr).not.toMatch(/\n\s+at /);
    expect(files()).toEqual(before);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it("seed names the missing data directory without a module stack trace", () => {
  missingInput(["scripts/seed.mjs", "--dry-run"], "missing corner folder", (dir) => {
    // The seed and the modules it imports, but no data/corners folder.
    for (const file of ["scripts/seed.mjs", "scripts/seed-core.mjs", "data/record-checks.mjs"]) {
      cpSync(resolve(file), join(dir, file));
    }
  });
});

it("seed refuses a partial set of corner files", () => {
  missingInput(
    [resolve("scripts/seed.mjs"), "--dry-run", "--data-dir", "."],
    "nyc-atlantic-flatbush.json",
    (dir) => {
      cpSync("data/corners", join(dir, "corners"), { recursive: true });
      cpSync("data/snapshots", join(dir, "snapshots"), { recursive: true });
      rmSync(join(dir, "corners/nyc-atlantic-flatbush.json"));
    },
  );
});

it("workflow guard names a missing lockfile", () => {
  missingInput([resolve("scripts/check-workflows.mjs")], "package-lock.json", () => {});
});

it("workflow guard names a missing workflow folder", () => {
  missingInput([resolve("scripts/check-workflows.mjs")], ".github/workflows", (dir) => {
    cpSync("package-lock.json", join(dir, "package-lock.json"));
  });
});

it("claims guard names a missing partner declaration file", () => {
  missingInput([resolve("scripts/check-claims.mjs")], "hackathon.md", (dir) => {
    const git = spawnSync("git", ["init", "-q"], { cwd: dir });
    expect(git.status).toBe(0);
    cpSync("src", join(dir, "src"), { recursive: true });
  });
});

it("bundle guard names a missing entry file even when build stats exist", () => {
  missingInput([resolve("scripts/check-bundle.mjs")], "dist/missing.js", (dir) => {
    mkdirSync(join(dir, ".bundle-stats"));
    const chunks = [{ fileName: "missing.js", isEntry: true, imports: [], modules: [] }];
    writeFileSync(join(dir, ".bundle-stats/chunks.json"), JSON.stringify(chunks));
  });
});

it("text guard gives a short error outside a Git repository", () => {
  missingInput([resolve("scripts/check-text.mjs")], "git ls-files", () => {});
});

it("seed refuses a missing private folder when explicitly requested", () => {
  missingInput(
    [resolve("scripts/seed.mjs"), "--dry-run", "--private-dir", "absent"],
    "absent",
    () => {},
  );
});

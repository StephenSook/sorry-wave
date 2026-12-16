import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

// Test the actual npm scripts on small fixtures, independent of the checkout's size.
function check(
  command: string,
  files: Record<string, string>,
  expected: RegExp,
  env: NodeJS.ProcessEnv = {},
) {
  const cwd = mkdtempSync(join(tmpdir(), "wave-count-"));
  try {
    symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
    cpSync("package.json", join(cwd, "package.json"));
    cpSync("scripts", join(cwd, "scripts"), { recursive: true });
    mkdirSync(join(cwd, "convex"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
    const result = spawnSync("npm", ["run", command], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(expected);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it("lint counts the files ESLint actually checked", () => {
  check(
    "lint",
    {
      "eslint.config.js": 'export default [{ignores:["scripts/**","ignored.js"]}];',
      "ignored.js": "bad syntax!",
      "test.js": "export const fixture = 1;",
    },
    /lint: 2 files checked/,
  );
});

it("format check reports how many paths Prettier considered after ignores", () => {
  check(
    "format:check",
    {
      ".prettierignore": "scripts/\nignored.js\n.prettierignore\npackage.json\n",
      "ignored.js": "bad syntax!",
      "test.js": "export const fixture = 1;\n",
      "test.md": "# Test fixture\n",
    },
    /format: 2 candidate paths/,
  );
});

it("format check still counts paths when the runner turns on color", () => {
  // GitHub's runner renders Prettier's prefix in color; the count must not depend on it.
  check(
    "format:check",
    {
      ".prettierignore": "scripts/\n.prettierignore\npackage.json\n",
      "test.js": "export const fixture = 1;\n",
    },
    /format: 1 candidate paths/,
    { FORCE_COLOR: "1" },
  );
});

it("typecheck lists build projects and reports the backend file count", () => {
  check(
    "typecheck",
    {
      "tsconfig.json": '{"files":["fixture.ts"],"compilerOptions":{"noEmit":true,"types":[]}}',
      "convex/tsconfig.json": '{"files":["../fixture.ts"],"compilerOptions":{"types":[]}}',
      "fixture.ts": "export const fixture = 1;",
    },
    /Projects in this build:[\s\S]*tsconfig.json[\s\S]*Files:\s+[1-9]\d*/,
  );
}, 15000);

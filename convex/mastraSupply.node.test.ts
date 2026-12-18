// Supply-chain and exposure checks for Mastra. A hijacked npm account published malicious
// @mastra versions in 2026 (OSSF MAL-2026-6010 lists @mastra/convex 1.2.2) with the dropper
// package easy-day-js, and @mastra/convex/server ships its storage as public mutations.
import { readFileSync } from "node:fs";
import * as mastraServer from "@mastra/convex/server";
import { expect, it } from "vitest";
import { modules } from "./test.setup";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const entries = Object.entries(lock.packages as Record<string, Record<string, unknown>>);
const PINNED = ["@mastra/core", "@mastra/convex", "zod"];

it("pins the Mastra packages to one exact version, matched by the lockfile", () => {
  for (const name of PINNED) {
    const wanted = pkg.dependencies[name];
    expect(wanted, name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(lock.packages[`node_modules/${name}`]?.version, name).toBe(wanted);
  }
  const mastra = entries.filter(([path]) => /(^|\/)node_modules\/@mastra\//.test(path));
  expect(mastra.length).toBeGreaterThanOrEqual(2);
  for (const [path, meta] of mastra) {
    expect(String(meta.resolved), path).toMatch(/^https:\/\/registry\.npmjs\.org\//);
    expect(String(meta.integrity), path).toMatch(/^sha512-/);
  }
});

it("has no known malicious Mastra package in the lockfile", () => {
  const names = entries.map(([path]) => path.replace(/^.*node_modules\//, ""));
  expect(names.length).toBeGreaterThan(100);
  expect(names).not.toContain("easy-day-js");
  for (const [path, meta] of entries) {
    if (path.endsWith("node_modules/@mastra/convex")) expect(meta.version).not.toBe("1.2.2");
  }
  // @mastra/server 1.62.0 to 1.76.0-alpha.6 is GHSA-8982-g8xm-3x5h. It is not used at all.
  expect(names).not.toContain("@mastra/server");
});

type Fn = { isPublic?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean };
const isFunction = (value: unknown): value is Fn =>
  typeof value === "function" &&
  Boolean((value as Fn).isQuery || (value as Fn).isMutation || (value as Fn).isAction);

it("registers none of Mastra's public functions and no public function next to Mastra", async () => {
  const theirs = Object.values(mastraServer).filter(
    (value) => isFunction(value) && value.isPublic === true,
  );
  // mastraStorage, mastraCache and the native vector query, mutation and action.
  expect(theirs.length).toBeGreaterThanOrEqual(2);
  let checked = 0;
  // The Convex runtime's global, which the Geospatial client checks for when it loads
  // (convex/geo.ts). convex-test sets it for its own runs; this test loads modules directly.
  (globalThis as { Convex?: unknown }).Convex ??= {};
  for (const [path, load] of Object.entries(modules)) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    if (path.endsWith("/convex.config.ts")) {
      // Loads only inside Convex. It must not install Mastra as a component.
      expect(source).not.toContain("@mastra/");
      continue;
    }
    if (path.includes("/_generated/")) continue;
    const usesMastra = source.includes("@mastra/");
    const exported = (await load()) as Record<string, unknown>;
    for (const [name, value] of Object.entries(exported)) {
      expect(theirs, `${path} exports ${name}`).not.toContain(value);
      if (usesMastra && isFunction(value)) {
        expect(value.isPublic, `${path} exports public ${name}`).not.toBe(true);
        checked += 1;
      }
    }
  }
  // mastraStorage.handle and mastraEvalRun.run, both internal.
  expect(checked).toBeGreaterThanOrEqual(2);
});

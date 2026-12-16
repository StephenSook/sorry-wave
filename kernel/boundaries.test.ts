// The shared approach-leg boundary fixture, kernel/fixtures/boundaries.json, run through the
// Python bake's place_leg (scripts/data/snapshot_lib.py, imported read-only). The Rust kernel
// runs the same file in kernel/tests/boundaries.rs, so both are held to one table of answers.

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface BoundaryCase {
  name: string;
  legs: number[];
  heading: number;
  leg: number | null;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const fixturePath = fileURLToPath(new URL("./fixtures/boundaries.json", import.meta.url));
const cases = (JSON.parse(readFileSync(fixturePath, "utf8")) as { cases: BoundaryCase[] }).cases;

// -I ignores the environment and the user's site packages; -B writes no __pycache__ into the
// repo. The script reads the fixture and prints one place_leg answer per case, as JSON.
const PYTHON = [
  "import json, sys",
  "sys.path.insert(0, sys.argv[1])",
  "import snapshot_lib",
  "cases = json.load(open(sys.argv[2]))['cases']",
  "out = []",
  "for c in cases:",
  "    legs = [{'legId': i, 'bearingDeg': b} for i, b in enumerate(c['legs'])]",
  "    out.append(snapshot_lib.place_leg(c['heading'], legs))",
  "print(json.dumps(out))",
].join("\n");

const cornersDir = fileURLToPath(new URL("../data/corners/", import.meta.url));

describe("the shared boundary fixture", () => {
  // The tenths contract assumes inputs carry at most one decimal place, so rounding to
  // tenths never moves a real corner. This holds the baked corners to that.
  it("has every baked corner bearing on a whole tenth of a degree", () => {
    const files = readdirSync(cornersDir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(4);
    const bearings = files.flatMap((f) => {
      const corner = JSON.parse(readFileSync(`${cornersDir}${f}`, "utf8")) as {
        legs: { legId: string; bearingDeg: number }[];
      };
      return corner.legs.map((leg) => ({ at: `${f} ${leg.legId}`, deg: leg.bearingDeg }));
    });
    expect(bearings.length).toBeGreaterThanOrEqual(14);
    for (const { at, deg } of bearings) {
      expect(Math.abs(deg * 10 - Math.round(deg * 10)), at).toBeLessThanOrEqual(1e-6);
    }
  });

  it("gives the same leg in the Python bake as the fixture records", () => {
    expect(cases.length).toBeGreaterThanOrEqual(22);
    const run = spawnSync(
      "python3",
      ["-I", "-B", "-c", PYTHON, `${root}scripts/data`, fixturePath],
      { encoding: "utf8" },
    );
    expect(run.error).toBeUndefined();
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const got = JSON.parse(run.stdout) as (number | null)[];
    expect(got).toHaveLength(cases.length);
    expect(cases.map((c, i) => ({ name: c.name, leg: got[i] }))).toEqual(
      cases.map((c) => ({ name: c.name, leg: c.leg })),
    );
  });
});

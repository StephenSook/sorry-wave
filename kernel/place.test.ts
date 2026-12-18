// Words to arrow, end to end: every generated-speech transcript in fixtures/speech goes
// through the parser and then the geometry kernel (the committed .wasm file), and the test
// checks the movement, the legs and the arrow. The expected legs below are written by hand
// from each corner's surveyed bearings, not computed by the code under test.

import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "../convex/parse/corners";
import { parseFinal } from "../convex/parse/grammar";
import { SorryKernel } from "../src/kernel/api";
import {
  ARC_LANE_OFFSET_M,
  ARC_POINTS,
  placeMovement,
  streetOfLeg,
  type PlaceLeg,
  type Placement,
} from "../src/kernel/place";
import { ALL, EXPECTED } from "../data/evals/speech/expected";

interface FixtureRow {
  corner: string;
  said: string;
  heard: string;
  expect: "LEFT" | "RIGHT" | "STRAIGHT" | "U_TURN";
}

const FIXTURE_FILES = ["stress-macos-say.json", "stress-elevenlabs.json", "stress-vendors.json"];
const SLUGS = Object.keys(CORNER_LEXICONS);

let module: WebAssembly.Module;
const legsBySlug = new Map<string, PlaceLeg[]>();
const rows: FixtureRow[] = [];

async function freshKernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(module, {}));
}

beforeAll(async () => {
  const file = await readFile(new URL("../convex/kernel/sorry_kernel.wasm", import.meta.url));
  module = await WebAssembly.compile(file);
  for (const slug of SLUGS) {
    const corner = JSON.parse(
      await readFile(new URL(`../data/corners/${slug}.json`, import.meta.url), "utf8"),
    ) as { legs: PlaceLeg[] };
    legsBySlug.set(
      slug,
      corner.legs.map((l) => ({ legId: l.legId, bearingDeg: l.bearingDeg })),
    );
  }
  for (const name of FIXTURE_FILES) {
    const fixture = JSON.parse(
      await readFile(new URL(`../fixtures/speech/${name}`, import.meta.url), "utf8"),
    ) as { about: string; rows: FixtureRow[] };
    expect(fixture.about).toMatch(/^Generated speech, not human\./);
    rows.push(...fixture.rows);
  }
});

function legs(slug: string): PlaceLeg[] {
  const found = legsBySlug.get(slug);
  if (!found) throw new Error(`no corner file for ${slug}`);
  return found;
}

/** "from>to" for every move a placement offers, sorted, so sets compare exactly. */
function pairs(p: Placement): string[] {
  if (p.status === "no_exit") return [];
  const moves = p.status === "placed" ? [p.move] : p.options;
  return moves.map((m) => `${m.fromLeg}>${m.toLeg}`).sort();
}

/** Compass bearing of a point from the corner centre. */
function bearingOf(x: number, y: number): number {
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

function angleGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

describe("the lexicons and the corner files name the same streets", () => {
  it.each(SLUGS)("%s", (slug) => {
    const fromLegs = [...new Set(legs(slug).map((l) => streetOfLeg(l.legId)))].sort();
    const fromWords = CORNER_LEXICONS[slug].streets.map((s) => s.id).sort();
    expect(fromWords).toEqual(fromLegs);
  });
});

describe("every turn at every corner has exactly the exits written above", () => {
  for (const [slug, byTurn] of Object.entries(ALL)) {
    for (const [movement, want] of Object.entries(byTurn)) {
      it(`${slug} ${movement}`, async () => {
        const p = placeMovement(await freshKernel(), legs(slug), {
          movement: movement as "LEFT" | "RIGHT" | "STRAIGHT",
        });
        expect(pairs(p)).toEqual(want);
      });
    }
  }
});

describe("generated speech, through the parser and the kernel", () => {
  it("covers every fixture row and every written sentence", () => {
    expect(rows.length).toBeGreaterThanOrEqual(228);
    expect(new Set(rows.map((r) => r.said))).toEqual(new Set(Object.keys(EXPECTED)));
  });

  it("reads the right movement from every transcript", () => {
    const wrong = rows
      .map((r) => ({ r, p: parseFinal(r.heard, CORNER_LEXICONS[r.corner]) }))
      .filter(({ r, p }) => p.kind !== "movement" || p.movement !== r.expect)
      .map(({ r, p }) => `${r.heard} => ${p.kind === "movement" ? p.movement : p.reason}`);
    expect(wrong).toEqual([]);
  });

  it("places every transcript on the legs written for its sentence, with a real arrow", async () => {
    const kernel = await freshKernel();
    const wrong: string[] = [];
    for (const r of rows) {
      const parsed = parseFinal(r.heard, CORNER_LEXICONS[r.corner]);
      if (parsed.kind !== "movement") {
        wrong.push(`${r.heard} => ${parsed.reason}`);
        continue;
      }
      const placed = placeMovement(kernel, legs(r.corner), parsed);
      const want = EXPECTED[r.said];
      if (placed.status !== want.status || pairs(placed).join() !== want.pairs.join()) {
        wrong.push(`${r.heard} => ${placed.status} ${pairs(placed).join(" ")}`);
        continue;
      }
      const moves =
        placed.status === "placed"
          ? [placed.move]
          : placed.status === "ambiguous"
            ? placed.options
            : [];
      const bearing = new Map(legs(r.corner).map((l) => [l.legId, l.bearingDeg]));
      for (const m of moves) {
        expect(m.arc).toHaveLength(ARC_POINTS * 2);
        expect(m.arc.every(Number.isFinite)).toBe(true);
        // The arrow starts out on the approach leg and ends out on the exit leg. The lane
        // offset turns each end by atan(offset / 30 m), about 6 degrees.
        const [x0, y0] = [m.arc[0], m.arc[1]];
        const [x1, y1] = [m.arc[m.arc.length - 2], m.arc[m.arc.length - 1]];
        const slack = (Math.atan(ARC_LANE_OFFSET_M / 30) * 180) / Math.PI + 1;
        expect(angleGap(bearingOf(x0, y0), bearing.get(m.fromLeg) ?? NaN)).toBeLessThan(slack);
        expect(angleGap(bearingOf(x1, y1), bearing.get(m.toLeg) ?? NaN)).toBeLessThan(slack);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("placement edge cases", () => {
  it("keeps both Atlantic approaches open for a right onto Flatbush", async () => {
    const p = placeMovement(await freshKernel(), legs("nyc-atlantic-flatbush"), {
      movement: "RIGHT",
      fromStreet: "atlantic",
      toStreet: "flatbush",
    });
    expect(pairs(p)).toEqual(["atlantic-nw>flatbush-se", "atlantic-se>flatbush-nw"]);
  });

  it("says no exit when the corner has none on the named streets", async () => {
    const p = placeMovement(await freshKernel(), legs("chi-halsted-roosevelt"), {
      movement: "LEFT",
      fromStreet: "halsted",
      toStreet: "halsted",
    });
    expect(p.status).toBe("no_exit");
  });

  it("refuses a leg id without a compass suffix", () => {
    expect(() => streetOfLeg("frey")).toThrow(/compass suffix/);
  });
});

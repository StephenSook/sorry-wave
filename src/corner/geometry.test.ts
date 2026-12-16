import { describe, expect, it } from "vitest";
import chicago from "../../data/corners/chi-halsted-roosevelt.json";
import chastain from "../../data/corners/ga-chastain-frey.json";
import nyc from "../../data/corners/nyc-atlantic-flatbush.json";
import chicagoManifest from "../../data/snapshots/chi-halsted-roosevelt/manifest.json";
import chicagoRecords from "../../data/snapshots/chi-halsted-roosevelt/records.json";
import nycManifest from "../../data/snapshots/nyc-atlantic-flatbush/manifest.json";
import nycRecords from "../../data/snapshots/nyc-atlantic-flatbush/records.json";
import gaFreyManifest from "../../data/snapshots/ga-chastain-frey/manifest.json";
import gaSkipManifest from "../../data/snapshots/ga-frey-skipspann/manifest.json";
import facts from "../../docs/facts.json";
import {
  ALWAYS_SHOWN_COUNT,
  clipPolyline,
  cornerGeometryProblem,
  extendLooseEnds,
  groupSpots,
  MARK_HALF_PX,
  placeLabels,
  spotCountLabels,
  spotLabelSize,
  spotMergeM,
  labelLengthM,
  legLabels,
  outward,
  roadPaths,
  roadWidthM,
  shortStreet,
  svgPath,
  VIEW_HALF_M,
  viewPercent,
  type CornerGeometry,
  type LabelRequest,
  type Pt,
} from "./geometry";

const CORNERS = [nyc, chicago, chastain] as unknown as CornerGeometry[];

describe("clipPolyline", () => {
  it("keeps a line that lies inside the square as it is", () => {
    const line: Pt[] = [
      [0, 0],
      [10, 5],
      [-20, 30],
    ];
    expect(clipPolyline(line, 50)).toEqual([line]);
  });

  it("cuts a line where it leaves the square", () => {
    expect(
      clipPolyline(
        [
          [0, 0],
          [100, 0],
        ],
        50,
      ),
    ).toEqual([
      [
        [0, 0],
        [50, 0],
      ],
    ]);
  });

  it("drops a line that lies wholly outside", () => {
    expect(
      clipPolyline(
        [
          [60, 60],
          [90, 70],
        ],
        50,
      ),
    ).toEqual([]);
  });

  it("splits a line that leaves and comes back into two parts", () => {
    const parts = clipPolyline(
      [
        [0, 40],
        [0, 80],
        [20, 80],
        [20, 40],
      ],
      50,
    );
    expect(parts).toEqual([
      [
        [0, 40],
        [0, 50],
      ],
      [
        [20, 50],
        [20, 40],
      ],
    ]);
  });

  it("keeps the part of a segment that crosses the square from outside to outside", () => {
    expect(
      clipPolyline(
        [
          [-100, 10],
          [100, 10],
        ],
        50,
      ),
    ).toEqual([
      [
        [-50, 10],
        [50, 10],
      ],
    ]);
  });
});

describe("outward", () => {
  it("turns a line so it starts at the end nearer the centre", () => {
    expect(
      outward([
        [40, 0],
        [5, 0],
      ]),
    ).toEqual([
      [5, 0],
      [40, 0],
    ]);
    const already: Pt[] = [
      [1, 1],
      [30, 30],
    ];
    expect(outward(already)).toEqual(already);
  });
});

describe("roadWidthM", () => {
  it("draws a two-way road wider than one carriageway of the same class", () => {
    expect(roadWidthM("primary", "no")).toBeGreaterThan(roadWidthM("primary", "yes"));
    expect(roadWidthM("secondary", "no")).toBeGreaterThan(roadWidthM("secondary", "yes"));
  });

  it("draws a bigger class at least as wide as a smaller one", () => {
    expect(roadWidthM("primary", "no")).toBeGreaterThanOrEqual(roadWidthM("secondary", "no"));
    expect(roadWidthM("secondary", "no")).toBeGreaterThanOrEqual(roadWidthM("tertiary", "no"));
  });

  it("gives an unknown class a positive width", () => {
    expect(roadWidthM("track", "no")).toBeGreaterThan(0);
  });
});

describe("svgPath", () => {
  it("flips north up and rounds to a tenth of a metre", () => {
    expect(
      svgPath([
        [1.04, 2],
        [3, -4.26],
      ]),
    ).toBe("M1 -2L3 4.3");
  });
});

describe("roadPaths", () => {
  it.each(CORNERS.map((c) => [c.slug, c] as const))(
    "keeps every point of %s inside the view and starts each road near the centre",
    (_slug, corner) => {
      const paths = roadPaths(corner);
      expect(paths.length).toBeGreaterThan(0);
      for (const p of paths) {
        expect(p.d.startsWith("M")).toBe(true);
        for (const [x, y] of p.points) {
          expect(Math.abs(x)).toBeLessThanOrEqual(VIEW_HALF_M + 1e-9);
          expect(Math.abs(y)).toBeLessThanOrEqual(VIEW_HALF_M + 1e-9);
        }
        const first = Math.hypot(...p.points[0]);
        const last = Math.hypot(...p.points[p.points.length - 1]);
        expect(first).toBeLessThanOrEqual(last);
        expect(p.widthM).toBeGreaterThan(0);
      }
    },
  );

  it("gives every road a key no other road in the corner has", () => {
    for (const corner of CORNERS) {
      const keys = roadPaths(corner).map((p) => p.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("extendLooseEnds", () => {
  const road = (osmWayId: number, points: Pt[]) => ({
    osmWayId,
    name: "Test Road",
    highway: "secondary",
    oneway: "no",
    points,
  });

  it("carries a road that stops inside the drawing on along its last segment", () => {
    const [line] = extendLooseEnds([
      road(1, [
        [0, 5],
        [0, 46],
      ]),
    ]);
    expect(line[0]).toEqual([0, 5]);
    expect(line[line.length - 1][0]).toBeCloseTo(0, 6);
    expect(line[line.length - 1][1]).toBeGreaterThan(VIEW_HALF_M * Math.SQRT2);
  });

  it("leaves an end that another road continues", () => {
    const lines = extendLooseEnds([
      road(1, [
        [0, 5],
        [0, 37],
      ]),
      road(2, [
        [0, 37],
        [0, 53],
      ]),
    ]);
    expect(lines[0]).toEqual([
      [0, 5],
      [0, 37],
    ]);
    expect(lines[1][0]).toEqual([0, 37]);
    expect(lines[1][lines[1].length - 1][1]).toBeGreaterThan(VIEW_HALF_M);
  });

  it("leaves an end near the centre, where roads meet", () => {
    const [line] = extendLooseEnds([
      road(1, [
        [0, 5],
        [0, 12],
      ]),
    ]);
    expect(line).toEqual([
      [0, 5],
      [0, 12],
    ]);
  });

  it("reaches the edge of the drawing on every leg of Halsted St x Roosevelt Rd", () => {
    const paths = roadPaths(chicago as unknown as CornerGeometry);
    const halstedNorth = paths.find(
      (p) => p.name.includes("Halsted") && p.points[p.points.length - 1][1] > 30,
    );
    expect(halstedNorth?.points[halstedNorth.points.length - 1][1]).toBeCloseTo(VIEW_HALF_M, 6);
  });
});

describe("shortStreet", () => {
  it.each([
    ["West Roosevelt Road", "Roosevelt Rd"],
    ["South Halsted Street", "Halsted St"],
    ["Atlantic Avenue", "Atlantic Ave"],
    ["Flatbush Avenue", "Flatbush Ave"],
    ["Barrett Lakes Boulevard", "Barrett Lakes Blvd"],
    ["Frey Road Northwest", "Frey Rd"],
    ["Frey Road", "Frey Rd"],
    ["Chastain Road", "Chastain Rd"],
    ["Skip Spann Connector", "Skip Spann Connector"],
  ])("shortens %s to %s", (name, short) => {
    expect(shortStreet(name)).toBe(short);
  });
});

describe("legLabels", () => {
  it.each(CORNERS.map((c) => [c.slug, c] as const))(
    "puts one label per leg of %s, wholly inside the view",
    (_slug, corner) => {
      const labels = legLabels(corner);
      expect(labels.map((l) => l.legId)).toEqual(corner.legs.map((l) => l.legId));
      for (const l of labels) {
        const r = Math.hypot(l.x, l.y);
        const half = labelLengthM(l.text) / 2;
        // The label runs along its leg, so its outer end is r + half from the centre.
        expect(r + half).toBeLessThanOrEqual(VIEW_HALF_M - 2);
        expect(r - half).toBeGreaterThan(5);
        expect(l.text).toBe(shortStreet(corner.legs.find((g) => g.legId === l.legId)!.name));
      }
    },
  );

  it("estimates a longer label as longer", () => {
    expect(labelLengthM("Barrett Lakes Blvd")).toBeGreaterThan(labelLengthM("Frey Rd"));
  });
});

describe("viewPercent", () => {
  it("maps the view's corners and centre to percentages of the drawing, north up", () => {
    expect(viewPercent(0, 0)).toEqual({ left: 50, top: 50 });
    expect(viewPercent(-VIEW_HALF_M, VIEW_HALF_M)).toEqual({ left: 0, top: 0 });
    expect(viewPercent(VIEW_HALF_M, -VIEW_HALF_M)).toEqual({ left: 100, top: 100 });
  });
});

describe("cornerGeometryProblem", () => {
  const good = () => JSON.parse(JSON.stringify(chicago)) as Record<string, unknown>;
  const slug = "chi-halsted-roosevelt";

  it("passes every real corner file", () => {
    for (const corner of CORNERS)
      expect(cornerGeometryProblem(corner, corner.slug)).toBeUndefined();
  });

  it("refuses a file for another corner", () => {
    expect(cornerGeometryProblem(good(), "nyc-atlantic-flatbush")).toMatch(/slug/);
  });

  it("refuses no roads or no legs", () => {
    expect(cornerGeometryProblem({ ...good(), roads: [] }, slug)).toMatch(/roads/);
    expect(cornerGeometryProblem({ ...good(), legs: [] }, slug)).toMatch(/legs/);
    expect(cornerGeometryProblem({ ...good(), roads: "x" }, slug)).toMatch(/roads/);
  });

  it("refuses a road point or a bearing that is not a finite number", () => {
    const badPoint = good();
    const roads = badPoint.roads as { points: unknown[] }[];
    roads[0].points[1] = [Number.NaN, 2];
    expect(cornerGeometryProblem(badPoint, slug)).toMatch(/point/);

    const shortRoad = good();
    (shortRoad.roads as { points: unknown[] }[])[0].points = [[1, 2]];
    expect(cornerGeometryProblem(shortRoad, slug)).toMatch(/point/);

    const badBearing = good();
    (badBearing.legs as { bearingDeg: unknown }[])[0].bearingDeg = "north";
    expect(cornerGeometryProblem(badBearing, slug)).toMatch(/bearing/);

    const badRadius = { ...good(), radius_m: Number.POSITIVE_INFINITY };
    expect(cornerGeometryProblem(badRadius, slug)).toMatch(/radius/);
  });

  it("refuses a bearing outside -360 to 360, which the label loop could not turn back", () => {
    const withBearing = (bearingDeg: number) => {
      const file = good();
      (file.legs as { bearingDeg: unknown }[])[0].bearingDeg = bearingDeg;
      return file;
    };
    // 1e21 - 180 is 1e21 in floating point, so legLabels' turn-back loop would never end.
    for (const bad of [1e21, -1e21, 360.1, -360.1]) {
      expect(cornerGeometryProblem(withBearing(bad), slug), String(bad)).toMatch(/bearing/);
    }
    for (const fine of [359.9, 360, -360, 0]) {
      const file = withBearing(fine);
      expect(cornerGeometryProblem(file, slug), String(fine)).toBeUndefined();
      expect(legLabels(file as unknown as CornerGeometry)).toHaveLength(
        (file.legs as unknown[]).length,
      );
    }
  });

  it("refuses something that is not an object", () => {
    expect(cornerGeometryProblem(null, slug)).toBeDefined();
    expect(cornerGeometryProblem([], slug)).toBeDefined();
  });
});

describe("groupSpots", () => {
  const pts = (rows: { x: number; y: number }[]): Pt[] => rows.map((r) => [r.x, r.y]);

  it("keeps every record: spot counts sum to the record count and the snapshot's row count", () => {
    for (const [rows, manifest] of [
      [nycRecords, nycManifest],
      [chicagoRecords, chicagoManifest],
    ] as const) {
      for (const widthPx of [330, 358, 594, 900]) {
        const spots = groupSpots(pts(rows), spotMergeM(widthPx));
        const total = spots.reduce((sum, s) => sum + s.count, 0);
        expect(total).toBe(rows.length);
        expect(total).toBe(manifest.row_count);
      }
    }
  });

  it("draws the same total that docs/facts.json states for each corner", () => {
    const factFor = (slug: string): number => {
      const fact = facts.find((f) => f.name === `${slug} crash records`);
      if (fact === undefined || typeof fact.value !== "number")
        throw new Error(`no fact for ${slug}`);
      return fact.value;
    };
    for (const [slug, rows] of [
      ["nyc-atlantic-flatbush", nycRecords],
      ["chi-halsted-roosevelt", chicagoRecords],
    ] as const) {
      const total = groupSpots(pts(rows), spotMergeM(358)).reduce((sum, s) => sum + s.count, 0);
      expect(total).toBe(factFor(slug));
    }
    // Georgia rows are private; the seed loads exactly the manifest's row_count.
    expect(gaFreyManifest.row_count).toBe(factFor("ga-chastain-frey"));
    expect(gaSkipManifest.row_count).toBe(factFor("ga-frey-skipspann"));
  });

  it("merges the NYC pile that sits within half a metre into one spot of 655", () => {
    const spots = groupSpots(pts(nycRecords), spotMergeM(358));
    expect(spots[0].count).toBe(655);
    expect(spots.length).toBeLessThan(12);
  });

  it("places each spot on a real record position, never between records", () => {
    const real = new Set(pts(chicagoRecords).map(([x, y]) => `${x},${y}`));
    for (const s of groupSpots(pts(chicagoRecords), spotMergeM(358))) {
      expect(real.has(`${s.x},${s.y}`)).toBe(true);
    }
  });

  it("merges marks that would overlap and keeps apart marks that would not", () => {
    // TEST DATA: made-up positions.
    const near: Pt[] = [
      [0, 0],
      [0, 0],
      [1, 0],
      [10, 10],
    ];
    expect(groupSpots(near, 2)).toEqual([
      { x: 0, y: 0, count: 3 },
      { x: 10, y: 10, count: 1 },
    ]);
    expect(groupSpots(near, 0.5)).toEqual([
      { x: 0, y: 0, count: 2 },
      { x: 1, y: 0, count: 1 },
      { x: 10, y: 10, count: 1 },
    ]);
    expect(groupSpots([], 2)).toEqual([]);
  });

  it("merges at about 2.3 to 2.6 m on a phone and less on a laptop", () => {
    expect(spotMergeM(358)).toBeGreaterThan(2.2);
    expect(spotMergeM(358)).toBeLessThan(2.7);
    expect(spotMergeM(594)).toBeLessThan(spotMergeM(358));
    expect(Number.isFinite(spotMergeM(0))).toBe(true);
  });
});

/** A box on screen, in CSS pixels from the drawing's top left. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every pair [i, j] of `boxes` that overlap, or, given `others`, every box i overlapping others[j]. */
function overlapping(boxes: Box[], others?: Box[]): [number, number][] {
  const pairs: [number, number][] = [];
  boxes.forEach((a, i) => {
    (others ?? boxes).forEach((b, j) => {
      if ((others !== undefined || j > i) && overlap(a, b)) pairs.push([i, j]);
    });
  });
  return pairs;
}

const markBox = ([x, y]: Pt): Box => ({
  x: x - MARK_HALF_PX,
  y: y - MARK_HALF_PX,
  w: 2 * MARK_HALF_PX,
  h: 2 * MARK_HALF_PX,
});

describe("the overlap check the label tests use", () => {
  it("finds a planted overlap between two labels and between a label and a mark", () => {
    // TEST DATA: planted boxes.
    const labels = [
      { x: 0, y: 0, w: 20, h: 12 },
      { x: 15, y: 6, w: 20, h: 12 },
      { x: 100, y: 100, w: 20, h: 12 },
    ];
    expect(overlapping(labels)).toEqual([[0, 1]]);
    expect(overlapping(labels, [markBox([110, 106])])).toEqual([[2, 0]]);
    expect(overlapping([labels[0], labels[2]])).toEqual([]);
  });
});

describe("spotCountLabels", () => {
  const pts = (rows: { x: number; y: number }[]): Pt[] => rows.map((r) => [r.x, r.y]);
  const cases = (
    [
      ["nyc-atlantic-flatbush", nycRecords],
      ["chi-halsted-roosevelt", chicagoRecords],
    ] as const
  ).flatMap(([slug, rows]) => [330, 358, 594].map((w) => [slug, w, rows] as const));

  it.each(cases)(
    "%s at %i px: no label overlaps another label or any mark, and every count of 10 or more shows",
    (_slug, widthPx, rows) => {
      const spots = groupSpots(pts(rows), spotMergeM(widthPx));
      const labels = spotCountLabels(spots, widthPx);
      expect(labels).toHaveLength(spots.length);
      const scale = widthPx / (2 * VIEW_HALF_M);
      const marks = spots.map((s) =>
        markBox([(s.x + VIEW_HALF_M) * scale, (VIEW_HALF_M - s.y) * scale]),
      );
      const shown: Box[] = [];
      labels.forEach((label, i) => {
        // A spot of one record has no count; every other spot has one, shown or hidden.
        expect(label === null).toBe(spots[i].count === 1);
        if (label === null) return;
        expect(label.count).toBe(spots[i].count);
        if (label.count >= ALWAYS_SHOWN_COUNT) expect(label.place).not.toBe("hidden");
        if (label.place === "hidden") return;
        shown.push({
          x: label.x + label.place.dx,
          y: label.y + label.place.dy,
          w: label.w,
          h: label.h,
        });
      });
      // Not vacuous: the busiest spot of each corner holds 10 or more and shows.
      expect(Math.max(...spots.map((s) => s.count))).toBeGreaterThanOrEqual(ALWAYS_SHOWN_COUNT);
      expect(shown.length).toBeGreaterThan(0);
      expect(overlapping(shown)).toEqual([]);
      expect(overlapping(shown, marks)).toEqual([]);
      for (const b of shown) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(widthPx);
        expect(b.y + b.h).toBeLessThanOrEqual(widthPx);
      }
    },
  );

  it("hides no count at NYC at 540 px, where the 9-crash spot has room beside its mark", () => {
    const labels = spotCountLabels(groupSpots(pts(nycRecords), spotMergeM(540)), 540);
    const hidden = labels.flatMap((l) => (l !== null && l.place === "hidden" ? [l.count] : []));
    expect(hidden).toEqual([]);
    expect(labels.some((l) => l?.count === 9)).toBe(true);
  });

  // The counts each shipped corner hides, pinned, so a change to the placement rule that hides
  // more shows up here. Read from spotCountLabels at each width.
  const HIDDEN: Record<string, Record<number, number[]>> = {
    "nyc-atlantic-flatbush": { 328: [], 358: [], 540: [], 594: [] },
    "chi-halsted-roosevelt": { 328: [], 358: [], 540: [3], 594: [3] },
  };
  it.each(
    (
      [
        ["nyc-atlantic-flatbush", nycRecords],
        ["chi-halsted-roosevelt", chicagoRecords],
      ] as const
    ).flatMap(([slug, rows]) => [328, 358, 540, 594].map((w) => [slug, w, rows] as const)),
  )("%s at %i px hides exactly the pinned counts", (slug, widthPx, rows) => {
    const labels = spotCountLabels(groupSpots(pts(rows), spotMergeM(widthPx)), widthPx);
    const hidden = labels.flatMap((l) => (l !== null && l.place === "hidden" ? [l.count] : []));
    expect(hidden).toEqual(HIDDEN[slug][widthPx]);
  });

  it("sizes a label by its digits and the drawing's width", () => {
    expect(spotLabelSize(655, 358).w).toBeGreaterThan(spotLabelSize(2, 358).w);
    expect(spotLabelSize(2, 594).h).toBeGreaterThan(spotLabelSize(2, 330).h);
    expect(spotLabelSize(2, 0)).toEqual(spotLabelSize(2, 358));
  });
});

describe("placeLabels", () => {
  // TEST DATA: planted positions and sizes, not real spots.
  const W = 20;
  const H = 12;
  const NE = { dx: MARK_HALF_PX + 1, dy: -H };
  const label = (x: number, y: number, count: number): LabelRequest => ({
    x,
    y,
    count,
    w: W,
    h: H,
  });

  it("gives the free space to the larger count, in whatever order the labels come", () => {
    // B sits just above A, so B's first choice (up and right) runs into A's.
    const a = label(100, 100, 2);
    const b = label(100, 100 - H + 1, 15);
    const marks: Pt[] = [
      [a.x, a.y],
      [b.x, b.y],
    ];
    const [small, big] = placeLabels([a, b], marks, 400);
    expect(big).toEqual(NE);
    expect(small).not.toEqual(NE);
    expect(placeLabels([b, a], marks, 400)[0]).toEqual(NE);
  });

  it("hides a small count with no free space and never a count of 10 or more", () => {
    // Marks every 8 px leave no gap a label fits in.
    const marks: Pt[] = [];
    for (let x = 4; x < 200; x += 8) for (let y = 4; y < 200; y += 8) marks.push([x, y]);
    const [big, small] = placeLabels([label(100, 100, 12), label(52, 52, 3)], [...marks], 200);
    expect(small).toBe("hidden");
    expect(big).not.toBe("hidden");
    if (big === "hidden") return;
    expect(100 + big.dx).toBeGreaterThanOrEqual(0);
    expect(100 + big.dx + W).toBeLessThanOrEqual(200);
    expect(100 + big.dy).toBeGreaterThanOrEqual(0);
    expect(100 + big.dy + H).toBeLessThanOrEqual(200);
  });

  it("takes the first place, up and right, when rounding leaves it a hair inside the gap", () => {
    // At x = 150 the up-right place came out 2.8e-14 px inside its own mark's gap and was
    // refused, so the label went up and left although up and right was free.
    for (const x of [100, 150, 151.3, 333.7]) {
      expect(placeLabels([label(x, 100, 2)], [[x, 100]], 400)[0], String(x)).toEqual(NE);
    }
  });

  it("keeps a label inside the drawing, moving it off the edge side", () => {
    // A mark at the right edge: up and right would leave the drawing, so the label goes left.
    const [place] = placeLabels([label(395, 100, 4)], [[395, 100]], 400);
    expect(place).not.toBe("hidden");
    if (place === "hidden") return;
    expect(395 + place.dx + W).toBeLessThanOrEqual(400);
    expect(place.dx).toBeLessThan(0);
  });
});

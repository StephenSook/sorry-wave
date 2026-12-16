// The corner drawing's geometry, worked out from a static corner file in data/corners.
// Pure functions: the components only lay the results out.
//
// Coordinates are local metres around the corner centre, x east and y north, as the corner
// files store them. The drawing shows a square VIEW_HALF_M metres each way from the centre,
// north up, so a metre is the same size on both axes and the 40 m circle stays a circle.

export type Pt = readonly [number, number];

export interface CornerLeg {
  legId: string;
  name: string;
  /** Outward bearing from the centre, degrees from north, clockwise. */
  bearingDeg: number;
}

export interface CornerRoad {
  osmWayId: number;
  name: string;
  highway: string;
  oneway: string;
  points: Pt[];
}

/** The fields of data/corners/<slug>.json that the drawing reads. */
export interface CornerGeometry {
  slug: string;
  center_name: string;
  radius_m: number;
  legs: CornerLeg[];
  roads: CornerRoad[];
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Why a fetched road file cannot be drawn for `slug`, or undefined when it can. A file with no
 * roads, no legs, a road of fewer than two points, or a coordinate, bearing or radius that is
 * not a finite number would leave the drawing blank with no error, so it is refused.
 */
export function cornerGeometryProblem(value: unknown, slug: string): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the file is not an object";
  }
  const file = value as Record<string, unknown>;
  if (file.slug !== slug) return `the file names slug "${String(file.slug)}"`;
  if (!finite(file.radius_m) || file.radius_m <= 0) return "radius_m is not a positive number";
  if (!Array.isArray(file.roads) || file.roads.length === 0) return "the file has no roads";
  if (!Array.isArray(file.legs) || file.legs.length === 0) return "the file has no legs";
  for (const [i, road] of file.roads.entries()) {
    const r = road as Partial<Record<keyof CornerRoad, unknown>> | null;
    if (typeof r?.name !== "string" || typeof r.highway !== "string") {
      return `road ${i} has no name or highway`;
    }
    if (!Array.isArray(r.points) || r.points.length < 2) return `road ${i} has under two points`;
    for (const p of r.points) {
      if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) {
        return `road ${i} has a point that is not two finite numbers`;
      }
    }
  }
  for (const [i, leg] of file.legs.entries()) {
    const l = leg as Partial<Record<keyof CornerLeg, unknown>> | null;
    if (typeof l?.legId !== "string" || typeof l.name !== "string")
      return `leg ${i} has no id or name`;
    if (!finite(l.bearingDeg)) return `leg ${i} has a bearing that is not a finite number`;
  }
  return undefined;
}

/** Half the side of the square the drawing shows, in metres. */
export const VIEW_HALF_M = 60;
/** Leg labels sit on their road this far from the centre. */
export const LABEL_DISTANCE_M = 47;

/**
 * The part of segment a to b inside the square, as the fractions t0 and t1 along it, or null.
 * Liang and Barsky's clip.
 */
function clipSegment(a: Pt, b: Pt, half: number): [number, number] | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] + half, half - a[0], a[1] + half, half - a[1]];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

function at(a: Pt, b: Pt, t: number): Pt {
  if (t === 0) return a;
  if (t === 1) return b;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** The parts of a polyline that lie inside the square of side 2 * half around the centre. */
export function clipPolyline(points: readonly Pt[], half: number): Pt[][] {
  const parts: Pt[][] = [];
  let current: Pt[] | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const clip = clipSegment(a, b, half);
    if (clip === null) {
      current = null;
      continue;
    }
    const [t0, t1] = clip;
    if (current !== null && t0 === 0) {
      current.push(at(a, b, t1));
    } else {
      current = [at(a, b, t0), at(a, b, t1)];
      parts.push(current);
    }
    if (t1 < 1) current = null;
  }
  return parts;
}

/** The line, turned when needed so it starts at the end nearer the centre. */
export function outward(points: readonly Pt[]): Pt[] {
  const first = Math.hypot(...points[0]);
  const last = Math.hypot(...points[points.length - 1]);
  return last < first ? [...points].reverse() : [...points];
}

/** Drawn width of a road, in metres: a whole road, or one carriageway of a divided one. */
const WIDTHS_M: Readonly<Record<string, readonly [twoWay: number, oneWay: number]>> = {
  primary: [20, 11],
  secondary: [16, 9],
  tertiary: [12, 7],
};
const OTHER_WIDTH_M: readonly [number, number] = [9, 5];

export function roadWidthM(highway: string, oneway: string): number {
  const [twoWay, oneWay] = WIDTHS_M[highway] ?? OTHER_WIDTH_M;
  return oneway === "yes" ? oneWay : twoWay;
}

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? 0 : r;
}

/** An SVG path through the points, with north up (SVG y grows downward). */
export function svgPath(points: readonly Pt[]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${round1(x)} ${round1(-y)}`).join("");
}

/** Compass bearing of a point from the centre, degrees from north, clockwise, in [0, 360). */
function bearingOf([x, y]: Pt): number {
  const deg = (Math.atan2(x, y) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
}

/** A road end this close to another road's end continues that road; nearer the centre, roads meet. */
const JOIN_TOLERANCE_M = 1;
const LOOSE_END_MIN_M = 30;

/**
 * The corner files hold each street only out to about 45 m to 60 m from the centre (the leg
 * radius the records use), so a street can stop short inside the drawing although it goes on
 * in the world. This carries each such loose end on, straight along its last segment, past the
 * edge of the drawing. Ends that another road continues, and ends near the centre, stay.
 */
export function extendLooseEnds(roads: readonly CornerRoad[]): Pt[][] {
  const ends = roads.flatMap((r) =>
    r.points.length > 0 ? [r.points[0], r.points[r.points.length - 1]] : [],
  );
  const joined = (p: Pt) =>
    ends.filter((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) <= JOIN_TOLERANCE_M).length > 1;
  const onward = (end: Pt, before: Pt): Pt | null => {
    if (Math.hypot(...end) < LOOSE_END_MIN_M || joined(end)) return null;
    const dx = end[0] - before[0];
    const dy = end[1] - before[1];
    const length = Math.hypot(dx, dy);
    // Only carry on a segment that heads away from the centre.
    if (length === 0 || dx * end[0] + dy * end[1] <= 0) return null;
    const reach = 2 * VIEW_HALF_M;
    return [end[0] + (dx / length) * reach, end[1] + (dy / length) * reach];
  };
  return roads.map(({ points }) => {
    const line = [...points];
    if (line.length < 2) return line;
    const tail = onward(line[line.length - 1], line[line.length - 2]);
    const head = onward(line[0], line[1]);
    if (tail) line.push(tail);
    if (head) line.unshift(head);
    return line;
  });
}

export interface RoadPath {
  /** Unique within the corner: the OSM way id and the part's number. */
  key: string;
  name: string;
  d: string;
  points: Pt[];
  widthM: number;
}

/**
 * Every road of the corner as it shows in the view: clipped to the square, each part drawn
 * from the end nearer the centre, in clockwise order from north by where each part ends. The
 * intro draws them in this order.
 */
export function roadPaths(corner: CornerGeometry, half = VIEW_HALF_M): RoadPath[] {
  const paths: (RoadPath & { order: number })[] = [];
  const lines = extendLooseEnds(corner.roads);
  corner.roads.forEach((road, r) => {
    clipPolyline(lines[r], half).forEach((part, i) => {
      const points = outward(part);
      paths.push({
        key: `${road.osmWayId}-${i}`,
        name: road.name,
        d: svgPath(points),
        points,
        widthM: roadWidthM(road.highway, road.oneway),
        order: bearingOf(points[points.length - 1]),
      });
    });
  });
  return paths
    .sort((a, b) => a.order - b.order)
    .map(({ order, ...path }) => {
      void order;
      return path;
    });
}

const PREFIXES = new Set(["North", "South", "East", "West"]);
const SUFFIXES = new Set([
  "North",
  "South",
  "East",
  "West",
  "Northeast",
  "Northwest",
  "Southeast",
  "Southwest",
]);
const TYPES: Readonly<Record<string, string>> = {
  Avenue: "Ave",
  Boulevard: "Blvd",
  Court: "Ct",
  Drive: "Dr",
  Lane: "Ln",
  Parkway: "Pkwy",
  Place: "Pl",
  Road: "Rd",
  Street: "St",
};

/** A street name as a map label: no compass words, the street type abbreviated. */
export function shortStreet(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length > 2 && SUFFIXES.has(words[words.length - 1])) words.pop();
  if (words.length > 2 && PREFIXES.has(words[0])) words.shift();
  const last = words.length - 1;
  if (last > 0 && Object.hasOwn(TYPES, words[last])) words[last] = TYPES[words[last]];
  return words.join(" ");
}

export interface LegLabel {
  legId: string;
  text: string;
  /** Centre of the label, in metres. */
  x: number;
  y: number;
  /** Rotation that lays the text along the road, in degrees, in [-90, 90). */
  angleDeg: number;
}

/**
 * One em of label text, in metres of the drawing. The label font is sized to this share of the
 * drawing's width (LABEL_FONT_SIZE in the components), so it holds at every drawing size.
 */
export const LABEL_EM_M = 3.5;
/** Average advance of one capital in the label font with its letter spacing, in em. */
const LABEL_CHAR_EM = 0.72;

/** How long a label's text runs, in metres of the drawing, about. */
export function labelLengthM(text: string): number {
  return text.length * LABEL_CHAR_EM * LABEL_EM_M;
}

/**
 * One label per leg, on the leg's road, turned to run along it and read left to right. A label
 * sits LABEL_DISTANCE_M out, or nearer the centre when its text would run past the drawing.
 */
export function legLabels(corner: CornerGeometry, half = VIEW_HALF_M): LegLabel[] {
  return corner.legs.map((leg) => {
    const rad = (leg.bearingDeg * Math.PI) / 180;
    let angle = leg.bearingDeg - 90;
    while (angle >= 90) angle -= 180;
    while (angle < -90) angle += 180;
    const text = shortStreet(leg.name);
    const r = Math.min(LABEL_DISTANCE_M, half - 2 - labelLengthM(text) / 2);
    return {
      legId: leg.legId,
      text,
      x: Math.sin(rad) * r,
      y: Math.cos(rad) * r,
      angleDeg: angle,
    };
  });
}

/** Where a point sits in the drawing, as percentages of its width and height from top left. */
export function viewPercent(
  x: number,
  y: number,
  half = VIEW_HALF_M,
): { left: number; top: number } {
  return { left: ((x + half) / (2 * half)) * 100, top: ((half - y) / (2 * half)) * 100 };
}

/** A place on the drawing holding one or more records, drawn as one mark. */
export interface Spot {
  x: number;
  y: number;
  count: number;
}

/** A mark's ring in CSS pixels: its radius and its line. RecordLayer draws it this size. */
export const MARK_RADIUS_PX = 3.2;
export const MARK_LINE_PX = 1.25;
/** The drawing's width on a common phone, used before the real width is known. */
const PHONE_DRAWING_PX = 358;

/**
 * How close two record positions are, in metres, when their marks would overlap on a drawing
 * `widthPx` CSS pixels wide: one ring's width at that scale. About 2.6 m on a phone.
 */
export function spotMergeM(widthPx: number): number {
  const px = widthPx > 0 ? widthPx : PHONE_DRAWING_PX;
  return (2 * MARK_RADIUS_PX + MARK_LINE_PX) / (px / (2 * VIEW_HALF_M));
}

/**
 * Groups records whose marks would overlap into spots, so a pile of records at one place reads
 * as one mark with its count instead of one ring hiding hundreds. Positions are taken busiest
 * first; each joins the first spot already within `mergeM` metres, else starts a spot. A spot
 * sits where its busiest position is, a place a record really gives, never between records.
 * The counts always add up to the number of records.
 */
export function groupSpots(points: readonly Pt[], mergeM: number): Spot[] {
  const exact = new Map<string, Spot>();
  for (const [x, y] of points) {
    const key = `${x},${y}`;
    const at = exact.get(key);
    if (at) at.count += 1;
    else exact.set(key, { x, y, count: 1 });
  }
  const busiestFirst = [...exact.values()].sort(
    (a, b) => b.count - a.count || a.x - b.x || a.y - b.y,
  );
  const spots: Spot[] = [];
  for (const p of busiestFirst) {
    const home = spots.find((s) => Math.hypot(s.x - p.x, s.y - p.y) < mergeM);
    if (home) home.count += p.count;
    else spots.push({ ...p });
  }
  return spots;
}

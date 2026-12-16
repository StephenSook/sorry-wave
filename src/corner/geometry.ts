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
 * not a finite number would leave the drawing blank with no error, so it is refused. So is a
 * bearing outside -360 to 360, which would hang the leg labels.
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
    // legLabels turns a bearing back into range 180 degrees at a time; far outside one turn,
    // such as 1e21, subtracting 180 changes nothing and the loop would never end.
    if (Math.abs(l.bearingDeg) > 360) return `leg ${i} has a bearing outside -360 to 360`;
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

/** The street name font's bounds, in CSS pixels; RoadLabels clamps LABEL_EM_M to them. */
export const STREET_LABEL_MIN_PX = 10;
export const STREET_LABEL_MAX_PX = 13;
/** RoadLabels pads a name 0.35 em each side and sets it 1 em tall with 0.25 em above and below. */
const STREET_LABEL_PAD_EM = 0.35;
const STREET_LABEL_HEIGHT_EM = 1.5;

/** A box turned about its centre by angleDeg, clockwise on screen, in CSS pixels. */
export interface TurnedBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angleDeg: number;
}

/**
 * The box a street name takes on a drawing `widthPx` CSS pixels wide, as RoadLabels draws it:
 * centred on the label's point and turned to run along its road.
 */
export function streetLabelBox(label: LegLabel, widthPx: number): TurnedBox {
  const font = Math.min(
    STREET_LABEL_MAX_PX,
    Math.max(STREET_LABEL_MIN_PX, (LABEL_EM_M / (2 * VIEW_HALF_M)) * widthPx),
  );
  const scale = widthPx / (2 * VIEW_HALF_M);
  return {
    cx: (label.x + VIEW_HALF_M) * scale,
    cy: (VIEW_HALF_M - label.y) * scale,
    w: (labelLengthM(label.text) / LABEL_EM_M) * font + 2 * STREET_LABEL_PAD_EM * font,
    h: STREET_LABEL_HEIGHT_EM * font,
    angleDeg: label.angleDeg,
  };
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

/** Half the side of the square a mark covers on screen, ring and line, in CSS pixels. */
export const MARK_HALF_PX = MARK_RADIUS_PX + MARK_LINE_PX / 2;
/** A spot that holds this many records or more always shows its count. */
export const ALWAYS_SHOWN_COUNT = 10;
/**
 * Clear space kept between a count label and its own mark, another label or a street name, so
 * it never touches them.
 */
const LABEL_GAP_PX = 1;
/** Clear space kept between a count label and any other spot's mark, so it reads as its own. */
const OTHER_MARK_GAP_PX = 2;
/**
 * How far a box may cross a gap or an edge and still count as clear, in CSS pixels. Each first
 * place sits exactly LABEL_GAP_PX from its own mark, and rounding (2.8e-14 px at x = 150) would
 * otherwise refuse it.
 */
const LABEL_TOLERANCE_PX = 1e-6;
/** How many half-label steps a count of 10 or more may move out from its mark to find room. */
const LABEL_RINGS = 8;
/**
 * How many half-label steps a smaller count may move out. One, so a count whose mark sits under
 * a street name (NYC's 2 at 16.99, -31.23 m) can clear the name and still read as its mark's.
 */
const SMALL_LABEL_RINGS = 1;
/**
 * One tabular figure, in em. Measured in Chromium: Nunito Sans's figures are 0.600 em wide and
 * its Arial fallback's 0.563, so the label box holds the digits with either face.
 */
const DIGIT_EM = 0.6;
/** Space on each side of the digits, and the line height, in em. */
const LABEL_PAD_EM = 0.3;
const LABEL_LINE = 1.3;

/** The spot count font size: 2.5% of the drawing's width, from 9 px to 12 px. */
export function spotLabelFontPx(widthPx: number): number {
  const px = widthPx > 0 ? widthPx : PHONE_DRAWING_PX;
  return Math.min(12, Math.max(9, 0.025 * px));
}

/** The box a spot count's label takes on a drawing `widthPx` CSS pixels wide. */
export function spotLabelSize(count: number, widthPx: number): { w: number; h: number } {
  const font = spotLabelFontPx(widthPx);
  // At 240 px the full line leaves no clear place for Chicago's 10. Trim the space
  // above and below the digits to keep the line within 4% of the view, down to one em.
  const px = widthPx > 0 ? widthPx : PHONE_DRAWING_PX;
  return {
    w: (String(count).length * DIGIT_EM + 2 * LABEL_PAD_EM) * font,
    h: Math.min(LABEL_LINE * font, Math.max(font, 0.04 * px)),
  };
}

/** A spot's count label to place: its mark's centre and the label's size, in CSS pixels. */
export interface LabelRequest {
  x: number;
  y: number;
  count: number;
  w: number;
  h: number;
}

/** A label's top left, from its mark's centre, in CSS pixels; or hidden. */
export type LabelPlace = { dx: number; dy: number } | "hidden";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Whether two boxes come closer than `gap` pixels, beyond LABEL_TOLERANCE_PX. */
function crowds(a: Box, b: Box, gap: number): boolean {
  const g = gap - LABEL_TOLERANCE_PX;
  return a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
}

/**
 * Whether a box comes closer than `gap` pixels to a turned box, beyond LABEL_TOLERANCE_PX. The
 * separating axis test on the four axes of the two boxes: they are clear when, along one axis,
 * the space between their shadows is at least the gap. A bounding box around the turned one
 * would block far more than the name covers.
 */
function crowdsTurned(a: Box, t: TurnedBox, gap: number): boolean {
  const g = gap - LABEL_TOLERANCE_PX;
  const rad = (t.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const ahw = a.w / 2;
  const ahh = a.h / 2;
  const thw = t.w / 2;
  const thh = t.h / 2;
  const dx = t.cx - (a.x + ahw);
  const dy = t.cy - (a.y + ahh);
  // The turned box's axes are u = (ux, uy) and v = (-uy, ux).
  if (Math.abs(dx) >= ahw + thw * Math.abs(ux) + thh * Math.abs(uy) + g) return false;
  if (Math.abs(dy) >= ahh + thw * Math.abs(uy) + thh * Math.abs(ux) + g) return false;
  if (Math.abs(dx * ux + dy * uy) >= thw + ahw * Math.abs(ux) + ahh * Math.abs(uy) + g) {
    return false;
  }
  if (Math.abs(-dx * uy + dy * ux) >= thh + ahw * Math.abs(uy) + ahh * Math.abs(ux) + g) {
    return false;
  }
  return true;
}

/**
 * The places a label may take around its mark, first choice first: up and right, right, down
 * and right, the same three on the left, then above and below. Each sits `out` pixels further
 * from the mark than the nearest place that clears it.
 */
function aroundMark(w: number, h: number, out: number): { dx: number; dy: number }[] {
  const d = MARK_HALF_PX + LABEL_GAP_PX + out;
  return [
    { dx: d, dy: -h - out },
    { dx: d, dy: -h / 2 },
    { dx: d, dy: out },
    { dx: -d - w, dy: -h - out },
    { dx: -d - w, dy: -h / 2 },
    { dx: -d - w, dy: out },
    { dx: -w / 2, dy: -d - h },
    { dx: -w / 2, dy: d },
  ];
}

const clampTo = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** Distance from a mark centre to the nearest point of a count box. */
function distanceToBox(b: Box, x: number, y: number): number {
  return Math.hypot(x - clampTo(x, b.x, b.x + b.w), y - clampTo(y, b.y, b.y + b.h));
}

/** The area two boxes share, in square pixels. */
function sharedArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The area a box shares with a turned box, in square pixels: the turned box's corners clipped to
 * each side of the box in turn (Sutherland and Hodgman), then measured (the shoelace formula).
 */
function sharedTurnedArea(a: Box, t: TurnedBox): number {
  const rad = (t.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let poly: Pt[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => [
    t.cx + ((u * t.w) / 2) * cos - ((v * t.h) / 2) * sin,
    t.cy + ((u * t.w) / 2) * sin + ((v * t.h) / 2) * cos,
  ]);
  // Each side as an axis (0 for x, 1 for y), the line it lies on, and which way is inside.
  const sides: [0 | 1, number, 1 | -1][] = [
    [0, a.x, 1],
    [0, a.x + a.w, -1],
    [1, a.y, 1],
    [1, a.y + a.h, -1],
  ];
  for (const [axis, at, way] of sides) {
    const inside = (p: Pt) => (p[axis] - at) * way >= 0;
    const cut = (p: Pt, q: Pt): Pt => {
      const f = (at - p[axis]) / (q[axis] - p[axis]);
      return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    };
    const next: Pt[] = [];
    poly.forEach((cur, i) => {
      const prev = poly[(i + poly.length - 1) % poly.length];
      if (inside(cur)) {
        if (!inside(prev)) next.push(cut(prev, cur));
        next.push(cur);
      } else if (inside(prev)) next.push(cut(prev, cur));
    });
    poly = next;
    if (poly.length === 0) return 0;
  }
  let twice = 0;
  poly.forEach(([x, y], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length];
    twice += x * y2 - x2 * y;
  });
  return Math.abs(twice) / 2;
}

/**
 * Places each spot's count label beside its mark, so that no label covers a mark, another label
 * or a street name (`streets`, turned boxes) and every label stays inside the drawing, `viewPx`
 * square. It keeps LABEL_GAP_PX from its own mark (the mark at its point), from other labels and
 * from street names, and OTHER_MARK_GAP_PX from every other mark. Its box must be strictly
 * nearer its own mark's centre than any other centre.
 * Larger counts go first and win the free space. A label tries eight places around its
 * mark, then the same eight half a label further out. Larger counts can move further out.
 * If none fit, slide along each side of the mark before hiding a small count. A count of
 * ALWAYS_SHOWN_COUNT or more still shows, preferring places nearest its own mark and then
 * the least overlap with marks, placed labels and street names. Positions and sizes are CSS
 * pixels from the top left. `marks` holds every mark. The result lines up with `labels`.
 */
export function placeLabels(
  labels: readonly LabelRequest[],
  marks: readonly Pt[],
  viewPx: number,
  streets: readonly TurnedBox[] = [],
): LabelPlace[] {
  const markBoxes: Box[] = marks.map(([x, y]) => ({
    x: x - MARK_HALF_PX,
    y: y - MARK_HALF_PX,
    w: 2 * MARK_HALF_PX,
    h: 2 * MARK_HALF_PX,
  }));
  /** The labels placed so far. */
  const taken: Box[] = [];
  const nearestOwnMark = (b: Box, own: LabelRequest) => {
    const distance = distanceToBox(b, own.x, own.y);
    return marks.every(
      ([x, y]) => (x === own.x && y === own.y) || distance < distanceToBox(b, x, y),
    );
  };
  const fits = (b: Box, own: LabelRequest) =>
    b.x >= -LABEL_TOLERANCE_PX &&
    b.y >= -LABEL_TOLERANCE_PX &&
    b.x + b.w <= viewPx + LABEL_TOLERANCE_PX &&
    b.y + b.h <= viewPx + LABEL_TOLERANCE_PX &&
    !marks.some(([x, y], j) =>
      crowds(b, markBoxes[j], x === own.x && y === own.y ? LABEL_GAP_PX : OTHER_MARK_GAP_PX),
    ) &&
    !taken.some((t) => crowds(b, t, LABEL_GAP_PX)) &&
    !streets.some((t) => crowdsTurned(b, t, LABEL_GAP_PX)) &&
    nearestOwnMark(b, own);
  const firstFree = (label: LabelRequest, rings: number) => {
    const { x, y, w, h } = label;
    const clear = (p: { dx: number; dy: number }) =>
      fits({ x: x + p.dx, y: y + p.dy, w, h }, label);
    for (let ring = 0; ring <= rings; ring++) {
      const free = aroundMark(w, h, (ring * h) / 2).find(clear);
      if (free) return free;
    }
    // A centred box can just miss a gap. Try half-pixel shifts along the four sides,
    // first at the usual clearance, then up to two pixels farther from the mark.
    for (let out = 0; out <= 2; out += 0.5) {
      const d = MARK_HALF_PX + LABEL_GAP_PX + out;
      for (let shift = 0.5; shift <= Math.max(w, h) / 2 + MARK_HALF_PX; shift += 0.5) {
        for (const offset of [-shift, shift]) {
          const free = [
            { dx: -w / 2 + offset, dy: d },
            { dx: -w / 2 + offset, dy: -d - h },
            { dx: d, dy: -h / 2 + offset },
            { dx: -d - w, dy: -h / 2 + offset },
          ].find(clear);
          if (free) return free;
        }
      }
    }
    return undefined;
  };
  const leastCovering = (label: LabelRequest) => {
    const { x, y, w, h } = label;
    let best = { dx: 0, dy: 0 };
    let bestOwned = false;
    let bestArea = Number.POSITIVE_INFINITY;
    for (let ring = 0; ring <= LABEL_RINGS; ring++) {
      for (const p of aroundMark(w, h, (ring * h) / 2)) {
        const b = {
          x: clampTo(x + p.dx, 0, Math.max(0, viewPx - w)),
          y: clampTo(y + p.dy, 0, Math.max(0, viewPx - h)),
          w,
          h,
        };
        const owned = nearestOwnMark(b, label);
        if (bestOwned && !owned) continue;
        const area =
          markBoxes.reduce((sum, t) => sum + sharedArea(b, t), 0) +
          taken.reduce((sum, t) => sum + sharedArea(b, t), 0) +
          streets.reduce((sum, t) => sum + sharedTurnedArea(b, t), 0);
        if (owned !== bestOwned || area < bestArea) {
          bestOwned = owned;
          bestArea = area;
          best = { dx: b.x - x, dy: b.y - y };
        }
      }
    }
    return best;
  };

  const places: LabelPlace[] = labels.map(() => "hidden");
  // Break ties from top to bottom so the lower mark's first choice (up and right)
  // does not take the space beside the mark above it.
  const busiestFirst = labels
    .map((_, i) => i)
    .sort((a, b) => labels[b].count - labels[a].count || labels[a].y - labels[b].y);
  for (const i of busiestFirst) {
    const label = labels[i];
    const always = label.count >= ALWAYS_SHOWN_COUNT;
    let place = firstFree(label, always ? LABEL_RINGS : SMALL_LABEL_RINGS);
    if (place === undefined && always) place = leastCovering(label);
    if (place === undefined) continue;
    places[i] = place;
    taken.push({ x: label.x + place.dx, y: label.y + place.dy, w: label.w, h: label.h });
  }
  return places;
}

/** A spot's count label, placed: where its mark sits, its size and font, and its place. */
export interface SpotCountLabel extends LabelRequest {
  fontPx: number;
  place: LabelPlace;
}

/**
 * The count label of every spot on a drawing `widthPx` CSS pixels wide, lined up with `spots`:
 * null for a spot of one record, which shows no count, else its label, placed by placeLabels
 * against every mark and every street name in `streets`. A hidden count still counts in the
 * drawing's text alternative.
 */
export function spotCountLabels(
  spots: readonly Spot[],
  widthPx: number,
  streets: readonly LegLabel[] = [],
): (SpotCountLabel | null)[] {
  const px = widthPx > 0 ? widthPx : PHONE_DRAWING_PX;
  const scale = px / (2 * VIEW_HALF_M);
  const marks: Pt[] = spots.map((s) => [(s.x + VIEW_HALF_M) * scale, (VIEW_HALF_M - s.y) * scale]);
  const asked = spots.flatMap((s, i) =>
    s.count > 1
      ? [{ spot: i, x: marks[i][0], y: marks[i][1], count: s.count, ...spotLabelSize(s.count, px) }]
      : [],
  );
  const places = placeLabels(
    asked,
    marks,
    px,
    streets.map((s) => streetLabelBox(s, px)),
  );
  const fontPx = spotLabelFontPx(px);
  const out: (SpotCountLabel | null)[] = spots.map(() => null);
  asked.forEach(({ spot, ...label }, k) => {
    out[spot] = { ...label, fontPx, place: places[k] };
  });
  return out;
}

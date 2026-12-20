import { splitMovementKey, type Movements } from "../kernel/movements";

// x and y are already relative to the centre of the corner. Only z changes units.
export const HEIGHT = 82;
export type Axis = { start: number; end: number };
type WindowDates = { windowStart: string; windowEnd: string };

export function timeAxis(dates: WindowDates, now: number): Axis {
  return {
    start: Date.parse(dates.windowStart),
    end: Math.max(now, Date.parse(dates.windowEnd) + 86_400_000),
  };
}

export function yearTicks(axis: Axis) {
  const startYear = new Date(axis.start).getUTCFullYear();
  // A January before the window would sit clamped at the floor, labelled with the wrong date.
  const first = Date.UTC(startYear, 0) < axis.start ? startYear + 1 : startYear;
  const span = new Date(axis.end).getUTCFullYear() - first;
  const step = span <= 5 ? 1 : span <= 10 ? 2 : 3;
  return Array.from({ length: span + 1 }, (_, i) => ({
    year: first + i,
    label: i % step === 0 || i === span,
  }));
}

export function dateZ(axis: Axis, ms: number) {
  return HEIGHT * Math.min(1, Math.max(0, (ms - axis.start) / (axis.end - axis.start)));
}

export function monthSnap(axis: Axis, time: number) {
  const d = new Date(time);
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth());
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1);
  const lower = Math.max(axis.start, month),
    upper = Math.min(next, axis.end);
  return time - lower < upper - time ? lower : upper;
}

// The server sends each record's local calendar day as "YYYY-MM-DD" and never a time of day.
// The view places a record at the start of that day (UTC midnight of the same date).
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export function dayStart(date: string): number | null {
  const m = DAY.exec(date);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Reject dates that roll over (a 31st of February becomes March 3).
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
}

type Row = {
  _id: string;
  x: number;
  y: number;
  date: string;
} & Movements;
type Pile = {
  corner: { sourceKind: string; legs: readonly { legId: string; bearingDeg: number }[] };
  records: readonly Row[];
  rowsHidden?: boolean;
};
export type Glyph = Pick<Row, "x" | "y"> & {
  id: string;
  occurredAt: number;
  z: number;
  kind: "dot" | "arrow";
  /** The movement the arrow is drawn under. */
  key?: string;
  /** The other ways the crash's vehicles moved: it matches these too. */
  others?: readonly string[];
  bearing?: number;
};

/** Whether a vehicle of this crash moved this way, the arrow's own or another. */
export function matchesKey(g: Glyph, key: string | undefined): boolean {
  return key !== undefined && (g.key === key || g.others?.includes(key) === true);
}

/** The maneuvers drawn as an arrow: the ones seed:movementKeyOf writes a movement for. */
const ARROW_MANEUVERS: ReadonlySet<string> = new Set(["STRAIGHT", "RIGHT", "LEFT", "U_TURN"]);

export function glyphs({ corner, records, rowsHidden }: Pile, axis: Axis): Glyph[] {
  if (rowsHidden) return [];
  const out: Glyph[] = [];
  for (const { _id, x, y, date, movementKey, otherMovements } of records) {
    const occurredAt = dayStart(date);
    // A record without a readable day has no place on the time axis, so it is not drawn.
    if (occurredAt === null) continue;
    const point = { id: _id, x, y, occurredAt, z: dateZ(axis, occurredAt) };
    out.push(glyph(point, movementKey, otherMovements));
  }
  return out;

  function glyph(
    point: Omit<Glyph, "kind">,
    key: string | undefined,
    others: readonly string[] | undefined,
  ): Glyph {
    // Georgia rows carry no movement, so they always stay dots. The server writes a record's
    // movement only from one of its own vehicles that was placed on a leg and went straight or
    // turned (seed:movementKeyOf), so the key alone says which leg the arrow comes from.
    const parts = corner.sourceKind === "arrows" && key ? splitMovementKey(key) : null;
    if (parts && ARROW_MANEUVERS.has(parts.maneuver)) {
      const leg = corner.legs.find((l) => l.legId === parts.legId);
      if (leg)
        return {
          ...point,
          kind: "arrow",
          key,
          ...(others === undefined ? {} : { others }),
          bearing: leg.bearingDeg,
        };
    }
    return { ...point, kind: "dot" };
  }
}

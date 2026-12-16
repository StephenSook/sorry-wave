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

type Row = {
  _id: string;
  source?: string;
  x: number;
  y: number;
  occurredAt: number;
  vehicles?: readonly { leg: string | null; maneuver: string }[];
  movementKey?: string;
};
type Pile = {
  corner: { sourceKind: string; legs: readonly { legId: string; bearingDeg: number }[] };
  records: readonly Row[];
  rowsHidden?: boolean;
};
export type Glyph = Pick<Row, "x" | "y" | "occurredAt"> & {
  id: string;
  z: number;
  kind: "dot" | "arrow";
  key?: string;
  bearing?: number;
};

export function glyphs({ corner, records, rowsHidden }: Pile, axis: Axis): Glyph[] {
  if (rowsHidden) return [];
  return records.map(({ _id, x, y, occurredAt, source, vehicles, movementKey: key }) => {
    const point = { id: _id, x, y, occurredAt, z: dateZ(axis, occurredAt) };
    if (corner.sourceKind === "arrows" && source !== "gdot" && key) {
      const vehicle = vehicles?.find(
        (v) =>
          v.leg &&
          v.leg + ":" + v.maneuver === key &&
          ["STRAIGHT", "RIGHT", "LEFT", "U_TURN"].includes(v.maneuver),
      );
      const leg = corner.legs.find((l) => l.legId === vehicle?.leg);
      if (leg) return { ...point, kind: "arrow", key, bearing: leg.bearingDeg };
    }
    return { ...point, kind: "dot" };
  });
}

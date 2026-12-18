// A corner's stored counts. corners.live and proof.summary read these instead of every crash
// record of the corner, on every call: the shown records only change in seed:finishRecords,
// which writes the tally in the same transaction. A stored tally that is missing, from another
// snapshot or from an older TALLY_VERSION is never read; the readers count the records instead.
//
// Two tables, because Convex reads a whole document: corners.live, the query every corner page
// and room holds open, needs only the counts (cornerTallies, about 1 KB). The judge door's
// points for the kernel run (cornerPoints, about 20 KB on Halsted x Roosevelt) are read only by
// proof.summary and proof.kernelParity.
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/** Bump when a tally's shape or meaning changes: older tallies are then ignored and rebuilt. */
export const TALLY_VERSION = 1;

/** A shown record's point and movement, all the geometry kernel reads. */
const tallyPoint = v.object({
  x: v.number(),
  y: v.number(),
  movementKey: v.optional(v.string()),
});

/** What makes a stored tally current: this version, and the corner's shown snapshot. */
const stamp = {
  cornerId: v.id("corners"),
  version: v.number(),
  snapshotSha256: v.string(),
};

export const tallyFields = {
  ...stamp,
  /** Records that show (not removed). */
  recordsTotal: v.number(),
  /** Shown records per movementKey; a Georgia (gdot) row never counts under a movement. */
  byMovement: v.record(v.string(), v.number()),
};

/**
 * The judge-door corner only: every shown record's point, in the order of the
 * by_corner_movement index, so proof.summary can run the kernel on them. At most 8,192 points,
 * Convex's array limit, which a snapshot's key list already holds to (seed:finishRecords).
 */
export const pointsFields = { ...stamp, points: v.array(tallyPoint) };

/** A stored counts document's fields, as a validator. */
export const tallyDoc = v.object(tallyFields);
type Counts = Omit<Infer<typeof tallyDoc>, "cornerId">;
type Point = Infer<typeof tallyPoint>;

/** A corner's tally as the readers use it: counts, plus the points on the judge door. */
export type TallyValues = Counts & { points?: Point[] };

type Shown = Pick<Doc<"records">, "x" | "y" | "movementKey" | "source" | "_creationTime">;

/** Undefined sorts first, as in a Convex index, then by text. */
function compareKeys(a: string | undefined, b: string | undefined) {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return a < b ? -1 : 1;
}

/** The tally of a corner's shown records. The one place the counts are computed. */
export function tallyOf(
  corner: Pick<Doc<"corners">, "snapshotSha256" | "judgeDoor">,
  shown: readonly Shown[],
): TallyValues {
  const byMovement: Record<string, number> = {};
  for (const r of shown) {
    if (r.source !== "gdot" && r.movementKey !== undefined)
      byMovement[r.movementKey] = (byMovement[r.movementKey] ?? 0) + 1;
  }
  const tally: TallyValues = {
    version: TALLY_VERSION,
    snapshotSha256: corner.snapshotSha256,
    recordsTotal: shown.length,
    byMovement,
  };
  if (corner.judgeDoor) {
    tally.points = [...shown]
      .sort(
        (a, b) => compareKeys(a.movementKey, b.movementKey) || a._creationTime - b._creationTime,
      )
      .map((r) => ({
        x: r.x,
        y: r.y,
        ...(r.movementKey === undefined ? {} : { movementKey: r.movementKey }),
      }));
  }
  return tally;
}

/** The corner's shown records, read in full: the fallback when no current tally exists. */
export async function scanShown(ctx: QueryCtx, corner: Doc<"corners">) {
  const rows = await ctx.db
    .query("records")
    .withIndex("by_corner_movement", (q) => q.eq("cornerId", corner._id))
    .collect();
  return rows.filter((r) => !r.removed);
}

function storedCounts(ctx: QueryCtx, cornerId: Id<"corners">) {
  return ctx.db
    .query("cornerTallies")
    .withIndex("by_corner", (q) => q.eq("cornerId", cornerId))
    .unique();
}

function storedPoints(ctx: QueryCtx, cornerId: Id<"corners">) {
  return ctx.db
    .query("cornerPoints")
    .withIndex("by_corner", (q) => q.eq("cornerId", cornerId))
    .unique();
}

function isCurrent(
  stored: { version: number; snapshotSha256: string } | null,
  corner: Doc<"corners">,
) {
  return (
    stored !== null &&
    stored.version === TALLY_VERSION &&
    stored.snapshotSha256 === corner.snapshotSha256
  );
}

/**
 * The corner's tally: the stored counts when they are current, and with `points` (judge door
 * only) the stored points when they are current too. Otherwise the whole tally is counted from
 * the records, and `stored` is false.
 */
export async function cornerTally(
  ctx: QueryCtx,
  corner: Doc<"corners">,
  { points = false }: { points?: boolean } = {},
): Promise<TallyValues & { stored: boolean }> {
  const counts = await storedCounts(ctx, corner._id);
  const wantPoints = points && corner.judgeDoor === true;
  const stored = wantPoints ? await storedPoints(ctx, corner._id) : null;
  if (counts !== null && isCurrent(counts, corner) && (!wantPoints || isCurrent(stored, corner))) {
    const tally: TallyValues & { stored: boolean } = {
      version: counts.version,
      snapshotSha256: counts.snapshotSha256,
      recordsTotal: counts.recordsTotal,
      byMovement: counts.byMovement,
      stored: true,
    };
    if (stored !== null) tally.points = stored.points;
    return tally;
  }
  const counted = tallyOf(corner, await scanShown(ctx, corner));
  if (!wantPoints) delete counted.points;
  return { ...counted, stored: false };
}

/** JSON with every object's keys sorted, so two equal values compare equal in any key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, val: unknown) =>
    val !== null && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : val,
  );
}

/**
 * Stores the corner's tally: its counts, and its points when it has them (judge door). A
 * points document left from when the corner was the judge door is removed. Writes only what
 * differs from what is stored. True when it wrote anything.
 */
export async function writeTally(ctx: MutationCtx, cornerId: Id<"corners">, tally: TallyValues) {
  const { points, ...counts } = tally;
  let wrote = false;

  const nextCounts = { cornerId, ...counts };
  const storedC = await storedCounts(ctx, cornerId);
  if (storedC === null) {
    await ctx.db.insert("cornerTallies", nextCounts);
    wrote = true;
  } else {
    const { _id, _creationTime, ...current } = storedC;
    void _creationTime;
    if (canonical(current) !== canonical(nextCounts)) {
      await ctx.db.replace("cornerTallies", _id, nextCounts);
      wrote = true;
    }
  }

  const storedP = await storedPoints(ctx, cornerId);
  if (points === undefined) {
    if (storedP !== null) {
      await ctx.db.delete("cornerPoints", storedP._id);
      wrote = true;
    }
    return wrote;
  }
  const nextPoints = {
    cornerId,
    version: counts.version,
    snapshotSha256: counts.snapshotSha256,
    points,
  };
  if (storedP === null) {
    await ctx.db.insert("cornerPoints", nextPoints);
    return true;
  }
  const { _id, _creationTime, ...current } = storedP;
  void _creationTime;
  if (canonical(current) === canonical(nextPoints)) return wrote;
  await ctx.db.replace("cornerPoints", _id, nextPoints);
  return true;
}

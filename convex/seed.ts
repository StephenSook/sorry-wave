// Seeds the four corners and their crash records from the snapshots in data/. Internal only:
// scripts/seed.mjs reads the files on a developer's machine, checks each file's sha256
// against its manifest, and calls these through `npx convex run`, in this order:
//   1. upsertCorner   once per corner
//   2. upsertRecords  per batch of at most MAX_RECORDS_PER_CALL rows
//   3. finishRecords  once per corner, with every sourceKey in the snapshot
// Every step is idempotent, so running the whole seed twice changes nothing.
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import {
  CHICAGO_DATASET_NOTE,
  CHICAGO_DISCLAIMER,
  CREDITS_BY_SOURCE,
  OSM_CREDIT,
} from "../data/attribution";
import { leg, vehicle } from "./schema";

/** 500 upserts write at most 500 documents, far under Convex's 16,000 writes per mutation. */
export const MAX_RECORDS_PER_CALL = 500;

type Source = Doc<"records">["source"];

type CornerMeta = {
  title: string;
  source: Source;
  sourceKind: Doc<"corners">["sourceKind"];
  judgeDoor: boolean;
  eraNotes?: string;
};

/** What the files do not say about each corner. The judge door opens on Halsted x Roosevelt. */
export const CORNER_CATALOG: Readonly<Record<string, CornerMeta>> = {
  "nyc-atlantic-flatbush": {
    title: "Atlantic Ave x Flatbush Ave",
    source: "nyc",
    sourceKind: "arrows",
    judgeDoor: false,
    // Checked against data/raw/nyc-atlantic-flatbush/vehicles.json: none of the 538 vehicle
    // rows of crashes before 2016 has a travel_direction.
    eraNotes:
      "NYC vehicle rows from before 2016 have no travel direction, so no crash from those years is placed on a leg.",
  },
  "chi-halsted-roosevelt": {
    title: "Halsted St x Roosevelt Rd",
    source: "chicago",
    sourceKind: "arrows",
    judgeDoor: true,
    eraNotes: CHICAGO_DATASET_NOTE,
  },
  "ga-chastain-frey": {
    title: "Chastain Rd x Frey Rd",
    source: "gdot",
    sourceKind: "dots",
    judgeDoor: false,
  },
  "ga-frey-skipspann": {
    title: "Frey Rd x Skip Spann Connector",
    source: "gdot",
    sourceKind: "dots",
    judgeDoor: false,
  },
};

function cornerMeta(slug: string): CornerMeta {
  if (!Object.prototype.hasOwnProperty.call(CORNER_CATALOG, slug)) {
    throw new ConvexError(`unknown corner slug "${slug}"`);
  }
  return CORNER_CATALOG[slug];
}

/** Credit lines for a corner: the crash source (plus Chicago's required notice), then OSM. */
export function attributionFor(source: Source): string[] {
  const crash: string[] = [CREDITS_BY_SOURCE[source]];
  if (source === "chicago") crash.push(CHICAGO_DISCLAIMER);
  return [...crash, OSM_CREDIT];
}

const TURN_CLASSES = new Set(["STRAIGHT", "LEFT", "RIGHT", "U_TURN"]);

/**
 * The movement a crash record is drawn and counted under: `${leg}:${maneuver}` of the first
 * vehicle that was placed on a leg and went straight, turned left or right, or made a U-turn.
 * Undefined when no vehicle qualifies (unplaced, stopped, parked, backing, changing lanes,
 * other, or no vehicles at all, as at the Georgia dots corners).
 */
export function movementKeyOf(
  vehicles: readonly { leg: string | null; maneuver: string }[],
): string | undefined {
  for (const v of vehicles) {
    if (v.leg !== null && TURN_CLASSES.has(v.maneuver)) return `${v.leg}:${v.maneuver}`;
  }
  return undefined;
}

const SHA256 = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UTC_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function requireSha256(label: string, value: string) {
  if (!SHA256.test(value)) throw new ConvexError(`${label} must be 64 lowercase hex characters`);
}

/** Deep equality for Convex values, ignoring object key order. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => same(x, b[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const otherKeys = Object.keys(bo).filter((k) => bo[k] !== undefined);
  return keys.length === otherKeys.length && keys.every((k) => same(ao[k], bo[k]));
}

/** The stored fields of a document, without _id and _creationTime. */
function fieldsOf<D extends { _id: unknown; _creationTime: number }>(doc: D) {
  const { _id, _creationTime, ...rest } = doc;
  void _id;
  void _creationTime;
  return rest;
}

async function cornerBySlug(ctx: MutationCtx, slug: string) {
  return await ctx.db
    .query("corners")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
}

/** The corner a batch belongs to, refusing a batch from any other snapshot. */
async function seededCorner(ctx: MutationCtx, slug: string, snapshotSha256: string) {
  const corner = await cornerBySlug(ctx, slug);
  if (corner === null) {
    throw new ConvexError(`no corner "${slug}" yet: run seed:upsertCorner first`);
  }
  if (corner.snapshotSha256 !== snapshotSha256) {
    throw new ConvexError(
      `corner "${slug}" was seeded from snapshot ${corner.snapshotSha256}, not ${snapshotSha256}`,
    );
  }
  return corner;
}

const change = v.union(v.literal("inserted"), v.literal("updated"), v.literal("unchanged"));

/** Inserts or updates one corner row. Title, kind, credits and judge door come from the catalog. */
export const upsertCorner = internalMutation({
  args: {
    slug: v.string(),
    city: v.string(),
    radiusM: v.number(),
    legs: v.array(leg),
    snapshotSha256: v.string(),
    windowStart: v.string(),
    windowEnd: v.string(),
  },
  returns: v.object({ cornerId: v.id("corners"), change }),
  handler: async (ctx, args) => {
    const meta = cornerMeta(args.slug);
    requireSha256("snapshotSha256", args.snapshotSha256);
    if (!DAY.test(args.windowStart) || !DAY.test(args.windowEnd)) {
      throw new ConvexError("windowStart and windowEnd must be YYYY-MM-DD");
    }
    if (args.windowStart > args.windowEnd) {
      throw new ConvexError("windowStart is after windowEnd");
    }
    if (!(args.radiusM > 0) || args.city.length === 0) {
      throw new ConvexError("radiusM must be positive and city must not be empty");
    }
    const legIds = args.legs.map((l) => l.legId);
    if (legIds.length === 0 || new Set(legIds).size !== legIds.length || legIds.includes("")) {
      throw new ConvexError("legs must be a non-empty list of distinct legIds");
    }

    const next = {
      slug: args.slug,
      title: meta.title,
      city: args.city,
      sourceKind: meta.sourceKind,
      radiusM: args.radiusM,
      legs: args.legs,
      ...(meta.eraNotes === undefined ? {} : { eraNotes: meta.eraNotes }),
      snapshotSha256: args.snapshotSha256,
      windowStart: args.windowStart,
      windowEnd: args.windowEnd,
      attribution: attributionFor(meta.source),
      judgeDoor: meta.judgeDoor,
    };
    const existing = await cornerBySlug(ctx, args.slug);
    if (existing === null) {
      return { cornerId: await ctx.db.insert("corners", next), change: "inserted" as const };
    }
    if (same(fieldsOf(existing), next)) {
      return { cornerId: existing._id, change: "unchanged" as const };
    }
    await ctx.db.replace("corners", existing._id, next);
    return { cornerId: existing._id, change: "updated" as const };
  },
});

const snapshotRecord = v.object({
  sourceKey: v.string(),
  /** UTC timestamp to the second, as written in records.json: "2015-08-29T19:50:00Z". */
  date: v.string(),
  x: v.number(),
  y: v.number(),
  collisionType: v.union(v.string(), v.null()),
  vehicles: v.array(vehicle),
  pedBike: v.union(v.boolean(), v.null()),
});

/**
 * Upserts one batch of a corner's records by [source, sourceKey] and marks each one present
 * (`removed: false`). Refuses the whole batch when the file's sha256 differs from the manifest,
 * when the corner was seeded from another snapshot, or when any row is malformed.
 */
export const upsertRecords = internalMutation({
  args: {
    slug: v.string(),
    /** The sha256 written in the snapshot's manifest.json. */
    snapshotSha256: v.string(),
    /** The sha256 the seed script computed over the records.json it read. */
    fileSha256: v.string(),
    records: v.array(snapshotRecord),
  },
  returns: v.object({ inserted: v.number(), updated: v.number(), unchanged: v.number() }),
  handler: async (ctx, args) => {
    requireSha256("snapshotSha256", args.snapshotSha256);
    requireSha256("fileSha256", args.fileSha256);
    if (args.fileSha256 !== args.snapshotSha256) {
      throw new ConvexError(
        `records file sha256 ${args.fileSha256} does not match its manifest (${args.snapshotSha256}); nothing was written`,
      );
    }
    if (args.records.length > MAX_RECORDS_PER_CALL) {
      throw new ConvexError(`send at most ${MAX_RECORDS_PER_CALL} records per call`);
    }
    const meta = cornerMeta(args.slug);
    const corner = await seededCorner(ctx, args.slug, args.snapshotSha256);
    const legIds = new Set(corner.legs.map((l) => l.legId));

    const seen = new Set<string>();
    const rows = args.records.map((r) => {
      if (r.sourceKey.length === 0 || seen.has(r.sourceKey)) {
        throw new ConvexError("every record needs a sourceKey, distinct within its snapshot");
      }
      seen.add(r.sourceKey);
      const occurredAt = UTC_SECOND.test(r.date) ? Date.parse(r.date) : NaN;
      if (!Number.isFinite(occurredAt)) {
        throw new ConvexError(`record ${r.sourceKey} has a bad date: ${JSON.stringify(r.date)}`);
      }
      if (!Number.isFinite(r.x) || !Number.isFinite(r.y)) {
        throw new ConvexError(`record ${r.sourceKey} has a bad position`);
      }
      if (meta.sourceKind === "dots" && r.vehicles.length > 0) {
        throw new ConvexError(
          `record ${r.sourceKey} has vehicles, but "${args.slug}" is a dots corner`,
        );
      }
      for (const veh of r.vehicles) {
        if (veh.leg !== null && !legIds.has(veh.leg)) {
          throw new ConvexError(`record ${r.sourceKey} names unknown leg "${veh.leg}"`);
        }
      }
      const movementKey = movementKeyOf(r.vehicles);
      return {
        cornerId: corner._id,
        source: meta.source,
        sourceKey: r.sourceKey,
        occurredAt,
        x: r.x,
        y: r.y,
        collisionType: r.collisionType,
        vehicles: r.vehicles,
        ...(movementKey === undefined ? {} : { movementKey }),
        pedBike: r.pedBike,
        removed: false,
      };
    });

    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    for (const next of rows) {
      const existing = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) =>
          q.eq("source", next.source).eq("sourceKey", next.sourceKey),
        )
        .unique();
      if (existing === null) {
        await ctx.db.insert("records", next);
        inserted++;
      } else if (existing.cornerId !== corner._id) {
        throw new ConvexError(`record ${next.sourceKey} already belongs to another corner`);
      } else if (same(fieldsOf(existing), next)) {
        unchanged++;
      } else {
        await ctx.db.replace("records", existing._id, next);
        updated++;
      }
    }
    return { inserted, updated, unchanged };
  },
});

/**
 * Closes a corner's seed. Every record of the corner whose sourceKey is not in the snapshot is
 * soft-deleted (`removed: true`), and every snapshot key must already be present. The key list
 * is one array, so a snapshot can hold at most 8,192 records (Convex's array limit); the scan
 * reads every record of the corner, well under the 32,000 documents a mutation may read.
 */
export const finishRecords = internalMutation({
  args: { slug: v.string(), snapshotSha256: v.string(), sourceKeys: v.array(v.string()) },
  returns: v.object({ removed: v.number(), active: v.number() }),
  handler: async (ctx, args) => {
    requireSha256("snapshotSha256", args.snapshotSha256);
    const corner = await seededCorner(ctx, args.slug, args.snapshotSha256);
    const keys = new Set(args.sourceKeys);
    if (keys.size !== args.sourceKeys.length) {
      throw new ConvexError("sourceKeys must be distinct");
    }

    let removed = 0;
    let active = 0;
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", corner._id))
      .collect();
    for (const record of records) {
      if (keys.has(record.sourceKey)) {
        if (!record.removed) active++;
      } else if (!record.removed) {
        await ctx.db.patch("records", record._id, { removed: true });
        removed++;
      }
    }
    if (active !== keys.size) {
      throw new ConvexError(
        `${keys.size - active} snapshot record(s) were never seeded: run seed:upsertRecords first`,
      );
    }
    return { removed, active };
  },
});

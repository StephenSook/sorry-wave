// Seeds the four corners and their crash records from the snapshots in data/. Internal only:
// scripts/seed.mjs reads the files on a developer's machine, checks each file's sha256
// against its manifest, and calls these through `npx convex run`, in this order:
//   1. upsertCorner   once per corner
//   2. upsertRecords  per batch of at most MAX_RECORDS_PER_CALL rows
//   3. finishRecords  once per corner, with every sourceKey in the snapshot
// Every step is idempotent, so running the whole seed twice changes nothing. A new snapshot is
// all or nothing as far as the page can see: upsertCorner stages it on an existing corner,
// new rows arrive hidden, and only finishRecords shows them and moves the corner onto it. A
// seed that stops halfway leaves the corner on its old snapshot, and the next run finishes it.
// Rows the old and new snapshot share are updated in place, so their new values can show
// before finishRecords; scripts/seed.mjs checks every row first, so a bad row cannot stop it.
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import {
  CHICAGO_CREDIT,
  CHICAGO_DATASET_NOTE,
  CHICAGO_DISCLAIMER,
  gdotCredit,
  NYC_CREDIT,
  OSM_CREDIT,
  snapshotDay,
} from "../data/attribution";
import { occurredAtOf, recordsProblem, SOURCE_KINDS } from "../data/record-checks.mjs";
import { leg, vehicle } from "./schema";

/** 500 upserts write at most 500 documents, far under Convex's 16,000 writes per mutation. */
export const MAX_RECORDS_PER_CALL = 500;

type Source = Doc<"records">["source"];

type CatalogEntry = {
  title: string;
  source: Source;
  judgeDoor: boolean;
  eraNotes?: string;
};

type CornerMeta = CatalogEntry & { sourceKind: Doc<"corners">["sourceKind"] };

/**
 * What the files do not say about each corner. The judge door opens on Halsted x Roosevelt.
 * Each corner's sourceKind lives in data/record-checks.mjs, which the seed script reads too.
 */
export const CORNER_CATALOG: Readonly<Record<string, CatalogEntry>> = {
  "nyc-atlantic-flatbush": {
    title: "Atlantic Ave x Flatbush Ave",
    source: "nyc",
    judgeDoor: false,
    // Checked against data/raw/nyc-atlantic-flatbush/vehicles.json: none of the 538 vehicle
    // rows of crashes before 2016 has a travel_direction.
    eraNotes:
      "NYC vehicle rows from before 2016 have no travel direction, so no crash from those years is placed on a leg.",
  },
  "chi-halsted-roosevelt": {
    title: "Halsted St x Roosevelt Rd",
    source: "chicago",
    judgeDoor: true,
    eraNotes: CHICAGO_DATASET_NOTE,
  },
  "ga-chastain-frey": {
    title: "Chastain Rd x Frey Rd",
    source: "gdot",
    judgeDoor: false,
  },
  "ga-frey-skipspann": {
    title: "Frey Rd x Skip Spann Connector",
    source: "gdot",
    judgeDoor: false,
  },
};

function cornerMeta(slug: string): CornerMeta {
  const has = (o: object) => Object.prototype.hasOwnProperty.call(o, slug);
  if (!has(CORNER_CATALOG) || !has(SOURCE_KINDS)) {
    throw new ConvexError(`unknown corner slug "${slug}"`);
  }
  return { ...CORNER_CATALOG[slug], sourceKind: SOURCE_KINDS[slug] };
}

/**
 * Credit lines for a corner: the crash source (plus Chicago's required notice), then OSM. The
 * Georgia credit names its snapshot by the UTC date of the manifest's retrieved_at.
 */
export function attributionFor(source: Source, retrievedAt: string): string[] {
  const crash =
    source === "gdot"
      ? [gdotCredit(retrievedAt)]
      : source === "chicago"
        ? [CHICAGO_CREDIT, CHICAGO_DISCLAIMER]
        : [NYC_CREDIT];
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

function requireSha256(label: string, value: string) {
  if (!SHA256.test(value)) throw new ConvexError(`${label} must be 64 lowercase hex characters`);
}

function requireRetrievedAt(value: string) {
  try {
    snapshotDay(value);
  } catch (err) {
    throw new ConvexError(err instanceof Error ? err.message : "retrievedAt is not valid");
  }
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

/**
 * The corner a batch belongs to, and the legs its rows are checked against. A batch must be of
 * the snapshot the corner waits for: the staged one when there is one, else its own.
 */
async function seededCorner(ctx: MutationCtx, slug: string, snapshotSha256: string) {
  const corner = await cornerBySlug(ctx, slug);
  if (corner === null) {
    throw new ConvexError(`no corner "${slug}" yet: run seed:upsertCorner first`);
  }
  const expected = corner.pending ?? corner;
  if (expected.snapshotSha256 !== snapshotSha256) {
    const staged =
      corner.pending === undefined ? "" : ` and has ${corner.pending.snapshotSha256} staged`;
    throw new ConvexError(
      `corner "${slug}" was seeded from snapshot ${corner.snapshotSha256}${staged}, not ${snapshotSha256}`,
    );
  }
  return { corner, legs: expected.legs };
}

type Snapshot = NonNullable<Doc<"corners">["pending"]>;

/** A corner's stored fields for a snapshot. Title, kind, credits and judge door: the catalog. */
function cornerFieldsFor(slug: string, snapshot: Snapshot) {
  const meta = cornerMeta(slug);
  return {
    slug,
    title: meta.title,
    city: snapshot.city,
    sourceKind: meta.sourceKind,
    radiusM: snapshot.radiusM,
    legs: snapshot.legs,
    ...(meta.eraNotes === undefined ? {} : { eraNotes: meta.eraNotes }),
    snapshotSha256: snapshot.snapshotSha256,
    windowStart: snapshot.windowStart,
    windowEnd: snapshot.windowEnd,
    attribution: attributionFor(meta.source, snapshot.retrievedAt),
    judgeDoor: meta.judgeDoor,
  };
}

const change = v.union(
  v.literal("inserted"),
  v.literal("unchanged"),
  v.literal("staged"),
  v.literal("skipped"),
);

/**
 * Inserts a corner row, or stages a changed one. A corner that is new is inserted as it is; its
 * records stay hidden until finishRecords. On an existing corner a different snapshot (or
 * catalog entry) is only staged in `pending`, and the corner keeps its fields until
 * finishRecords; when nothing differs, any stale staging is cleared. With `createOnly` (the
 * seed sends it when a corner's private records file is missing) an existing corner is left
 * exactly as it is, and only a missing one is inserted.
 */
export const upsertCorner = internalMutation({
  args: {
    slug: v.string(),
    city: v.string(),
    radiusM: v.number(),
    legs: v.array(leg),
    snapshotSha256: v.string(),
    windowStart: v.string(),
    windowEnd: v.string(),
    /** The manifest's retrieved_at; the Georgia credit names the snapshot by its UTC day. */
    retrievedAt: v.string(),
    createOnly: v.optional(v.boolean()),
  },
  returns: v.object({ cornerId: v.id("corners"), change }),
  handler: async (ctx, args) => {
    cornerMeta(args.slug); // refuses an unknown slug before anything else
    requireSha256("snapshotSha256", args.snapshotSha256);
    requireRetrievedAt(args.retrievedAt);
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

    const snapshot: Snapshot = {
      city: args.city,
      radiusM: args.radiusM,
      legs: args.legs,
      snapshotSha256: args.snapshotSha256,
      windowStart: args.windowStart,
      windowEnd: args.windowEnd,
      retrievedAt: args.retrievedAt,
    };
    const next = cornerFieldsFor(args.slug, snapshot);
    const existing = await cornerBySlug(ctx, args.slug);
    if (existing === null) {
      return { cornerId: await ctx.db.insert("corners", next), change: "inserted" as const };
    }
    if (args.createOnly === true) {
      return { cornerId: existing._id, change: "skipped" as const };
    }
    const { pending, ...current } = fieldsOf(existing);
    const staged = same(current, next) ? undefined : snapshot;
    if (same(pending, staged)) {
      return { cornerId: existing._id, change: "unchanged" as const };
    }
    await ctx.db.patch("corners", existing._id, { pending: staged });
    return { cornerId: existing._id, change: "staged" as const };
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
 * Upserts one batch of a corner's records by [source, sourceKey]. A new row arrives hidden
 * (`removed: true`) and an existing row keeps whether it shows; finishRecords decides that.
 * Refuses the whole batch when the file's sha256 differs from the manifest, when the corner
 * waits for another snapshot, or when any row is malformed.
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
    const { corner, legs } = await seededCorner(ctx, args.slug, args.snapshotSha256);
    const legIds = new Set(legs.map((l) => l.legId));

    // The same checks scripts/seed.mjs runs over the whole file before its first call.
    const problem = recordsProblem(args.records, { sourceKind: meta.sourceKind, legIds });
    if (problem !== undefined) {
      const key = args.records[problem.index].sourceKey;
      throw new ConvexError(
        `record ${key === "" ? `#${problem.index + 1}` : key} of "${args.slug}" ${problem.reason}`,
      );
    }

    const rows = args.records.map((r) => {
      const movementKey = movementKeyOf(r.vehicles);
      return {
        cornerId: corner._id,
        source: meta.source,
        sourceKey: r.sourceKey,
        occurredAt: occurredAtOf(r.date),
        x: r.x,
        y: r.y,
        collisionType: r.collisionType,
        vehicles: r.vehicles,
        ...(movementKey === undefined ? {} : { movementKey }),
        pedBike: r.pedBike,
      };
    });

    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    for (const row of rows) {
      const existing = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) =>
          q.eq("source", row.source).eq("sourceKey", row.sourceKey),
        )
        .unique();
      if (existing === null) {
        await ctx.db.insert("records", { ...row, removed: true });
        inserted++;
        continue;
      }
      const next = { ...row, removed: existing.removed };
      if (existing.cornerId !== corner._id) {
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
 * Closes a corner's seed, in one transaction. Every snapshot key must already be present. Each
 * record in the snapshot shows (`removed: false`), every other record of the corner is
 * soft-deleted, and a staged snapshot moves into the corner's fields. The key list is one
 * array, so a snapshot can hold at most 8,192 records (Convex's array limit); the scan reads
 * every record of the corner, well under the 32,000 documents a mutation may read.
 */
export const finishRecords = internalMutation({
  args: { slug: v.string(), snapshotSha256: v.string(), sourceKeys: v.array(v.string()) },
  returns: v.object({
    removed: v.number(),
    revealed: v.number(),
    active: v.number(),
    corner: v.union(v.literal("updated"), v.literal("unchanged")),
  }),
  handler: async (ctx, args) => {
    requireSha256("snapshotSha256", args.snapshotSha256);
    const { corner } = await seededCorner(ctx, args.slug, args.snapshotSha256);
    const keys = new Set(args.sourceKeys);
    if (keys.size !== args.sourceKeys.length) {
      throw new ConvexError("sourceKeys must be distinct");
    }

    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", corner._id))
      .collect();
    const present = records.filter((r) => keys.has(r.sourceKey)).length;
    if (present !== keys.size) {
      throw new ConvexError(
        `${keys.size - present} snapshot record(s) were never seeded: run seed:upsertRecords first`,
      );
    }

    let removed = 0;
    let revealed = 0;
    for (const record of records) {
      if (keys.has(record.sourceKey)) {
        if (record.removed) {
          await ctx.db.patch("records", record._id, { removed: false });
          revealed++;
        }
      } else if (!record.removed) {
        await ctx.db.patch("records", record._id, { removed: true });
        removed++;
      }
    }

    const active = keys.size;
    if (corner.pending === undefined) {
      return { removed, revealed, active, corner: "unchanged" as const };
    }
    await ctx.db.replace("corners", corner._id, cornerFieldsFor(args.slug, corner.pending));
    return { removed, revealed, active, corner: "updated" as const };
  },
});

// Seeds the four corners and their crash records from the snapshots in data/. Internal only:
// scripts/seed.mjs reads the files on a developer's machine, checks each file's sha256
// against its manifest, and calls these through `npx convex run`, in this order:
//   1. upsertCorner   once per corner
//   2. upsertRecords  per batch of at most MAX_RECORDS_PER_CALL rows
//   3. finishRecords  once per corner, with every sourceKey in the snapshot
// Every step is idempotent, so running the whole seed twice changes nothing the page shows. A
// new snapshot is all or nothing as far as the page can see: upsertCorner stages it on an
// existing corner, upsertRecords writes each record's new values only into its `staged` slot
// (a new record also arrives hidden), and only finishRecords copies those values into the
// fields the page reads, shows new records and moves the corner onto the snapshot, all in one
// transaction. A seed that stops partway leaves every shown value as it was, and the next run
// finishes it. A corner's first seed is all or nothing too: upsertCorner inserts a new corner
// with `staging: true`, which the public queries treat as unknown, and only finishRecords
// clears it. scripts/seed.mjs checks every row first, so a bad row cannot stop it partway.
import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  CHICAGO_CREDIT,
  CHICAGO_DATASET_NOTE,
  CHICAGO_DISCLAIMER,
  gdotCredit,
  NYC_CREDIT,
  OSM_CREDIT,
} from "../data/attribution";
import {
  cornerProblem,
  keyListSha256,
  LEG_ID,
  occurredAtOf,
  recordsProblem,
  SOURCE_KINDS,
  SOURCES,
} from "../data/record-checks.mjs";
import { leg, vehicle } from "./schema";
import { addToStoredTally, cornerTally, shownCount, tallyOf, writeTally } from "./tallies";

/** 500 upserts write at most 500 documents, far under Convex's 16,000 writes per mutation. */
export const MAX_RECORDS_PER_CALL = 500;

type Source = Doc<"records">["source"];

type CatalogEntry = {
  title: string;
  judgeDoor: boolean;
  eraNotes?: string;
};

type CornerMeta = CatalogEntry & { source: Source; sourceKind: Doc<"corners">["sourceKind"] };

/**
 * What the files do not say about each corner. The judge door opens on Halsted x Roosevelt.
 * Each corner's source and sourceKind live in data/record-checks.mjs, which the seed scripts
 * read too.
 */
export const CORNER_CATALOG: Readonly<Record<string, CatalogEntry>> = {
  "nyc-atlantic-flatbush": {
    title: "Atlantic Ave x Flatbush Ave",
    judgeDoor: false,
    // Checked against data/raw/nyc-atlantic-flatbush/vehicles.json: none of the 538 vehicle
    // rows of crashes before 2016 has a travel_direction.
    eraNotes:
      "NYC vehicle rows from before 2016 have no travel direction, so no crash from those years is placed on a leg.",
  },
  "chi-halsted-roosevelt": {
    title: "Halsted St x Roosevelt Rd",
    judgeDoor: true,
    eraNotes: CHICAGO_DATASET_NOTE,
  },
  "ga-chastain-frey": {
    title: "Chastain Rd x Frey Rd",
    judgeDoor: false,
  },
  "ga-frey-skipspann": {
    title: "Frey Rd x Skip Spann Connector",
    judgeDoor: false,
  },
};

function cornerMeta(slug: string): CornerMeta {
  const has = (o: object) => Object.prototype.hasOwnProperty.call(o, slug);
  if (!has(CORNER_CATALOG) || !has(SOURCE_KINDS) || !has(SOURCES)) {
    throw new ConvexError(`unknown corner slug "${slug}"`);
  }
  return { ...CORNER_CATALOG[slug], source: SOURCES[slug], sourceKind: SOURCE_KINDS[slug] };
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

/** The values a snapshot sets on a record (recordValueFields in convex/schema.ts). */
type RecordValues = Omit<NonNullable<Doc<"records">["staged"]>, "snapshotSha256">;

/** The values the page shows for a record now. */
function shownValuesOf(record: Doc<"records">): RecordValues {
  return {
    occurredAt: record.occurredAt,
    x: record.x,
    y: record.y,
    collisionType: record.collisionType,
    vehicles: record.vehicles,
    ...(record.movementKey === undefined ? {} : { movementKey: record.movementKey }),
    pedBike: record.pedBike,
  };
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
    retrievedAt: snapshot.retrievedAt,
    windowStart: snapshot.windowStart,
    windowEnd: snapshot.windowEnd,
    attribution: attributionFor(meta.source, snapshot.retrievedAt),
    judgeDoor: meta.judgeDoor,
    ...keyListOf(snapshot),
  };
}

/** A snapshot's bound key list (convex/schema.ts), or nothing when it has none. */
function keyListOf(snapshot: { rowCount?: number; keysSha256?: string }) {
  return snapshot.rowCount === undefined || snapshot.keysSha256 === undefined
    ? {}
    : { rowCount: snapshot.rowCount, keysSha256: snapshot.keysSha256 };
}

const change = v.union(
  v.literal("inserted"),
  v.literal("unchanged"),
  v.literal("staged"),
  v.literal("skipped"),
);

/**
 * upsertCorner's arguments. CORNER_ARG_FIELDS in data/record-checks.mjs names the same fields,
 * so the seed scripts refuse an unknown one before any call; convex/corners.test.ts holds the
 * two in step.
 */
export const upsertCornerArgs = {
  slug: v.string(),
  city: v.string(),
  radiusM: v.number(),
  legs: v.array(leg),
  snapshotSha256: v.string(),
  windowStart: v.string(),
  windowEnd: v.string(),
  /** The manifest's retrieved_at; the Georgia credit names the snapshot by its UTC day. */
  retrievedAt: v.string(),
  /**
   * The snapshot's record count and the sha256 of its sorted sourceKeys (keyListText in
   * data/record-checks.mjs). finishRecords refuses any other key list. Required unless
   * createOnly, which sends no records.
   */
  rowCount: v.optional(v.number()),
  keysSha256: v.optional(v.string()),
  createOnly: v.optional(v.boolean()),
  /**
   * Re-seed a corner that holds records the daily refresh added, which finishRecords deletes
   * unless the bake lists them. Without it, such a re-seed is refused before any write (refreshGuard). The seed scripts
   * send it only with --discard-refresh.
   */
  discardRefresh: v.optional(v.boolean()),
};

/**
 * Refuses a re-seed of a corner that holds records the daily refresh added, unless the call
 * says to discard them: finishRecords would delete them without a word.
 */
function refreshGuard(corner: Doc<"corners">, discardRefresh: boolean | undefined) {
  const added = corner.refresh?.added ?? 0;
  if (added > 0 && discardRefresh !== true) {
    throw new ConvexError(
      `corner "${corner.slug}" holds ${added} record(s) the daily refresh added, which this seed would drop; run it with --discard-refresh to drop them until the next daily run adds them back; nothing was written`,
    );
  }
}

/**
 * Inserts a corner row, or stages a changed one. A corner that is new is inserted with
 * `staging: true`: the page treats it as unknown, and its records stay hidden, until its first
 * finishRecords. On an existing corner a different snapshot (or catalog entry) is only staged in
 * `pending`, and the corner keeps its fields until finishRecords; when nothing differs, any
 * stale staging is cleared. Whenever `pending` changes, every record's `staged` slot is cleared
 * too. With `createOnly` (the seed sends it when a corner's private records file is missing) an
 * existing corner is left exactly as it is, and only a missing one is inserted, with
 * `staging: true` like any new corner, since no records arrive for it.
 */
export const upsertCorner = internalMutation({
  args: upsertCornerArgs,
  returns: v.object({ cornerId: v.id("corners"), change }),
  handler: async (ctx, args) => {
    cornerMeta(args.slug); // refuses an unknown slug before anything else
    // Every metadata check, from the table the seed scripts run before their first call.
    const problem = cornerProblem(args);
    if (problem !== undefined) throw new ConvexError(problem);

    const snapshot: Snapshot = {
      city: args.city,
      radiusM: args.radiusM,
      legs: args.legs,
      snapshotSha256: args.snapshotSha256,
      windowStart: args.windowStart,
      windowEnd: args.windowEnd,
      retrievedAt: args.retrievedAt,
      ...keyListOf(args),
    };
    const next = cornerFieldsFor(args.slug, snapshot);
    const existing = await cornerBySlug(ctx, args.slug);
    if (existing === null) {
      const cornerId = await ctx.db.insert("corners", { ...next, staging: true });
      return { cornerId, change: "inserted" as const };
    }
    if (args.createOnly === true) {
      return { cornerId: existing._id, change: "skipped" as const };
    }
    refreshGuard(existing, args.discardRefresh);
    // A sha256 names one file, so one key list. Once a snapshot is bound, on the corner or in
    // `pending`, another key list under the same sha is refused before any write: a shorter one
    // would let finishRecords hide the rows it leaves out. A corner with no binding (stored
    // before it existed) is bound by this call as a changed snapshot.
    for (const held of [existing, existing.pending]) {
      if (
        held !== undefined &&
        held.snapshotSha256 === args.snapshotSha256 &&
        held.rowCount !== undefined &&
        held.keysSha256 !== undefined &&
        (held.rowCount !== args.rowCount || held.keysSha256 !== args.keysSha256)
      ) {
        throw new ConvexError(
          `snapshot ${args.snapshotSha256} of "${args.slug}" is already bound to a different key list; nothing was written`,
        );
      }
    }
    // `staging`, `refresh` and `bakeWindow` are bookkeeping, not part of the snapshot:
    // finishRecords clears `staging`, and clears the other two when it discards the refresh's
    // records. A window the refresh widened differs from the bake's, so it stages the snapshot
    // again, and finishing that puts the bake's window back.
    const { pending, staging, refresh, bakeWindow, ...current } = fieldsOf(existing);
    void staging;
    void refresh;
    void bakeWindow;
    const staged = same(current, next) ? undefined : snapshot;
    if (same(pending, staged)) {
      return { cornerId: existing._id, change: "unchanged" as const };
    }
    await ctx.db.patch("corners", existing._id, { pending: staged });
    // Every record staged so far was checked against the snapshot this replaces, even one with
    // the same sha256 (its legs may differ). Drop them all, so a later finishRecords counts only
    // records staged for the new snapshot. A record that snapshot inserted and that never showed
    // is deleted: left hidden, its key would read as on file and the refresh would never add it.
    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", existing._id))
      .collect();
    for (const record of records) {
      if (record.unpublished === true) {
        await ctx.db.delete("records", record._id);
      } else if (record.staged !== undefined) {
        await ctx.db.patch("records", record._id, { staged: undefined });
      }
    }
    return { cornerId: existing._id, change: "staged" as const };
  },
});

/**
 * One row of a snapshot's records.json, as seed:upsertRecords accepts it. data/record-checks.mjs
 * checks the same fields before the seed sends anything; keep the two in step.
 */
export const snapshotRecord = v.object({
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
 * Stages one batch of a corner's records by [source, sourceKey]: each record's values go into
 * its `staged` slot, tagged with the snapshot's sha256, and the fields the page reads stay as
 * they are. A new row arrives hidden (`removed: true`) and an existing row keeps whether it
 * shows; finishRecords decides that. Refuses the whole batch when the file's sha256 differs
 * from the manifest, when the corner waits for another snapshot, or when any row is malformed.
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
    const problem = recordsProblem(args.records, {
      source: meta.source,
      sourceKind: meta.sourceKind,
      legIds,
    });
    if (problem !== undefined) {
      const key = args.records[problem.index].sourceKey;
      throw new ConvexError(
        `record ${key === "" ? `#${problem.index + 1}` : key} of "${args.slug}" ${problem.reason}`,
      );
    }

    const rows = args.records.map((r) => {
      const movementKey = movementKeyOf(r.vehicles);
      const values: RecordValues = {
        occurredAt: occurredAtOf(r.date),
        x: r.x,
        y: r.y,
        collisionType: r.collisionType,
        vehicles: r.vehicles,
        ...(movementKey === undefined ? {} : { movementKey }),
        pedBike: r.pedBike,
      };
      return { sourceKey: r.sourceKey, values };
    });

    // `updated` counts records whose shown values change when finishRecords runs; `unchanged`
    // counts records that will show the same values. Only the staged slot is written, and not at
    // all for a record that already shows these values on a corner settled on this snapshot
    // (no snapshot pending, first seed finished): finishRecords keeps it as it is, so an
    // identical re-run writes nothing.
    const settled = corner.pending === undefined && corner.staging !== true;
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    for (const { sourceKey, values } of rows) {
      const staged = { snapshotSha256: args.snapshotSha256, ...values };
      const existing = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) => q.eq("source", meta.source).eq("sourceKey", sourceKey))
        .unique();
      if (existing === null) {
        // Hidden until finishRecords, which shows it with the values of its staged slot.
        await ctx.db.insert("records", {
          cornerId: corner._id,
          source: meta.source,
          sourceKey,
          ...values,
          removed: true,
          staged,
          unpublished: true,
        });
        inserted++;
        continue;
      }
      if (existing.cornerId !== corner._id) {
        throw new ConvexError(`record ${sourceKey} already belongs to another corner`);
      }
      const sameValues = same(shownValuesOf(existing), values);
      if (sameValues) unchanged++;
      else updated++;
      if (settled && sameValues && !existing.removed && existing.staged === undefined) continue;
      if (!same(existing.staged, staged)) {
        await ctx.db.patch("records", existing._id, { staged });
      }
    }
    return { inserted, updated, unchanged };
  },
});

/**
 * Closes a corner's seed, in one transaction. Every snapshot key must already be present. Each
 * record in the snapshot takes the values staged for this snapshot and shows
 * (`removed: false`), every other record of the corner is soft-deleted, every staged slot is
 * cleared, and a staged snapshot moves into the corner's fields. A corner in its first seed
 * loses its `staging` mark here, so it shows on the page only with all its records.
 *
 * Size. Convex's per-mutation limits (node_modules/convex/docs/production/state/limits.mdx,
 * "Transactions" and "Values"): 16,000 documents written, 32,000 scanned, 16 MiB read and
 * 16 MiB written, and 8,192 elements in an array. The key list is one array, so a snapshot can
 * hold at most 8,192 records, and so can the judge door's stored points. This reads every
 * record of the corner once and writes each at most once, plus the corner and its tally (counts,
 * and points on the judge door): 677 writes at most for the largest corner today (Atlantic x
 * Flatbush, 674 records), far under 16,000. convex/corners.test.ts holds a 674-record finish to
 * that.
 */
export const finishRecords = internalMutation({
  args: {
    slug: v.string(),
    snapshotSha256: v.string(),
    sourceKeys: v.array(v.string()),
    discardRefresh: v.optional(v.boolean()),
  },
  returns: v.object({
    removed: v.number(),
    revealed: v.number(),
    active: v.number(),
    corner: v.union(v.literal("updated"), v.literal("unchanged")),
  }),
  handler: async (ctx, args) => {
    requireSha256("snapshotSha256", args.snapshotSha256);
    const { corner } = await seededCorner(ctx, args.slug, args.snapshotSha256);
    // Checked again here: the refresh may have added records since seed:upsertCorner.
    refreshGuard(corner, args.discardRefresh);
    const keys = new Set(args.sourceKeys);
    if (keys.size !== args.sourceKeys.length) {
      throw new ConvexError("sourceKeys must be distinct");
    }
    // The key list must be the one bound to the snapshot at upsertCorner, so a re-run that
    // sends fewer keys, or other keys, can never hide records. Checked before any write.
    const bound = corner.pending ?? corner;
    const snapshot = `snapshot ${args.snapshotSha256} of "${args.slug}"`;
    if (bound.rowCount === undefined || bound.keysSha256 === undefined) {
      throw new ConvexError(`${snapshot} has no key list bound to it: run seed:upsertCorner first`);
    }
    if (keys.size !== bound.rowCount) {
      throw new ConvexError(
        `sourceKeys hold ${keys.size} key(s), but ${snapshot} has ${bound.rowCount}; nothing was written`,
      );
    }
    if ((await keyListSha256(args.sourceKeys)) !== bound.keysSha256) {
      throw new ConvexError(`sourceKeys are not the key list of ${snapshot}; nothing was written`);
    }
    // A snapshot staged before the legId compass check must not go live with a leg id that
    // streetOfLeg cannot read: the text line's YES would throw on it.
    if (!bound.legs.every((l) => LEG_ID.test(l.legId))) {
      throw new ConvexError(
        `${snapshot} has a leg id without a compass suffix: run seed:upsertCorner again; nothing was written`,
      );
    }

    const records = await ctx.db
      .query("records")
      .withIndex("by_corner_date", (q) => q.eq("cornerId", corner._id))
      .collect();
    // A key counts when its record was staged by this snapshot, or, on a corner settled on this
    // snapshot, when its record already shows and nothing is staged on it (seed:upsertRecords
    // skips such a record because its values are unchanged). A record staged by another
    // snapshot, or shown on a corner moving to a new one, does not stand in for a row this seed
    // never sent.
    const settled = corner.pending === undefined && corner.staging !== true;
    const stagedHere = (r: Doc<"records">) =>
      keys.has(r.sourceKey) && r.staged?.snapshotSha256 === args.snapshotSha256;
    const shownHere = (r: Doc<"records">) =>
      settled && keys.has(r.sourceKey) && !r.removed && r.staged === undefined;
    const present = new Set(
      records.filter((r) => stagedHere(r) || shownHere(r)).map((r) => r.sourceKey),
    ).size;
    if (present !== keys.size) {
      throw new ConvexError(
        `${keys.size - present} snapshot record(s) were never seeded: run seed:upsertRecords first`,
      );
    }

    let removed = 0;
    let revealed = 0;
    // Counts the records that show once this finishes; checked against the key list below.
    let active = 0;
    // Each record that shows once this finishes, with its final values, for the tally.
    const shown: Parameters<typeof tallyOf>[1][number][] = [];
    for (const record of records) {
      const { staged } = record;
      if (stagedHere(record) && staged !== undefined) {
        if (record.removed) revealed++;
        active++;
        const { snapshotSha256, ...values } = staged;
        void snapshotSha256;
        shown.push({ ...values, source: record.source, _creationTime: record._creationTime });
        await ctx.db.replace("records", record._id, {
          cornerId: record.cornerId,
          source: record.source,
          sourceKey: record.sourceKey,
          ...values,
          removed: false,
        });
      } else if (shownHere(record)) {
        // Already shows this snapshot's values: no write.
        active++;
        shown.push(record);
      } else if (record.unpublished === true || record.addedAt !== undefined) {
        // Inserted by another snapshot's seed and never shown, or added by the daily refresh and
        // not in this bake: deleted, not hidden, so the next refresh adds it if the city lists it.
        if (!record.removed) removed++;
        await ctx.db.delete("records", record._id);
      } else if (!record.removed || staged !== undefined) {
        if (!record.removed) removed++;
        await ctx.db.patch("records", record._id, { removed: true, staged: undefined });
      }
    }
    if (active !== keys.size) {
      // Throwing undoes every write above: the mutation is one transaction.
      throw new ConvexError(
        `finishing would show ${active} records, not the snapshot's ${keys.size}; nothing was written`,
      );
    }

    // A seed that changes which records show, on a corner that already showed some, dates the new
    // count: the other city's last check can be older than this change (src/components/freshness.ts).
    const changedAt =
      corner.staging !== true && refreshedSlug(args.slug) && removed + revealed > 0
        ? { added: 0, changedAt: new Date().toISOString() }
        : undefined;
    let change: "updated" | "unchanged" = "unchanged";
    if (corner.pending !== undefined) {
      // The snapshot's fields replace the corner's, without `staging`, so it shows from now on.
      await ctx.db.replace("corners", corner._id, {
        ...cornerFieldsFor(args.slug, corner.pending),
        ...(changedAt === undefined ? {} : { refresh: changedAt }),
      });
      change = "updated";
    } else if (corner.staging === true) {
      await ctx.db.patch("corners", corner._id, { staging: undefined });
      change = "updated";
    }
    // A corner that stays on its snapshot keeps its fields, so the refresh's count is cleared
    // here, and the bake's window put back: the records it added are deleted above. (A replaced
    // corner has neither `refresh` nor `bakeWindow`.)
    if (corner.pending === undefined && (corner.refresh?.added ?? 0) > 0) {
      await ctx.db.patch("corners", corner._id, {
        refresh: changedAt,
        bakeWindow: undefined,
        ...(corner.bakeWindow ?? {}),
      });
      change = "updated";
    }
    // The counts the pages read, from the same records, in the same transaction.
    const finished = await ctx.db.get("corners", corner._id);
    if (finished === null) throw new ConvexError(`corner "${args.slug}" vanished while finishing`);
    await writeTally(ctx, corner._id, tallyOf(finished, shown));
    return { removed, revealed, active, corner: change };
  },
});

/** Every corner's id, for backfillTallies. */
export const cornerIds = internalQuery({
  args: {},
  returns: v.array(v.id("corners")),
  handler: async (ctx) => (await ctx.db.query("corners").collect()).map((c) => c._id),
});

/**
 * Writes one corner's tally when its stored tally is missing or out of date, from its records.
 * "current": the readers already read its stored tally, which is not read past. "written": they
 * read the one just written. "unusable": they still count the records, because the corner has
 * no record count bound to its snapshot (seeded before seed:upsertCorner bound one) or its
 * records do not match that count; a full seed of the corner fixes it. "skipped": a staging
 * corner (no shown records yet) or a corner removed since its id was listed.
 */
export const backfillCornerTally = internalMutation({
  args: { cornerId: v.id("corners") },
  returns: v.union(
    v.literal("written"),
    v.literal("current"),
    v.literal("unusable"),
    v.literal("skipped"),
  ),
  handler: async (ctx, { cornerId }) => {
    const corner = await ctx.db.get("corners", cornerId);
    if (corner === null || corner.staging === true) return "skipped";
    // A stale or missing tally comes back counted from the records, read once.
    const { stored, ...counted } = await cornerTally(ctx, corner, { points: true });
    if (stored) return "current";
    // A tally counted from the records passes every other check the readers make
    // (convex/tallies.ts); only the record count bound to the snapshot can refuse it. Decided
    // from the one scan above, never a second, so a corner with a long history of removed
    // records is read once per deploy. An unusable tally is not written. The count includes the
    // records the daily refresh inserted, as the readers' own check does.
    const expected = shownCount(corner);
    if (expected === undefined || counted.recordsTotal !== expected) return "unusable";
    await writeTally(ctx, corner._id, counted);
    return "written";
  },
});

/**
 * Writes the tally of every corner whose stored tally is missing or out of date. Each corner is
 * its own transaction, so the backfill reads no more records at once than seed:finishRecords
 * already did for that corner. Idempotent: a second run writes nothing. scripts/deploy.sh runs
 * it after each backend deploy, so tallies exist for corners seeded before tallies did, and a
 * new TALLY_VERSION is rebuilt at once. `unusable` counts the corners whose pages still read
 * every record (see backfillCornerTally); the deploy log shows it.
 */
export const backfillTallies = internalAction({
  args: {},
  returns: v.object({ written: v.number(), current: v.number(), unusable: v.number() }),
  handler: async (ctx): Promise<{ written: number; current: number; unusable: number }> => {
    const counts = { written: 0, current: 0, unusable: 0 };
    for (const cornerId of await ctx.runQuery(internal.seed.cornerIds, {})) {
      const result = await ctx.runMutation(internal.seed.backfillCornerTally, { cornerId });
      if (result !== "skipped") counts[result]++;
    }
    return counts;
  },
});

// ---------------------------------------------------------------------------------------------
// The daily refresh (convex/recordsRefresh.ts, docs/RECORDS-REFRESH.md). It only inserts: it
// never changes or hides a record on file. These live here because seed.ts is the one module
// that writes crash records (convex/corners.test.ts).

/** The sources the refresh reads. Georgia (gdot) is updated by hand and never read. */
export const REFRESHED_SOURCES: ReadonlySet<string> = new Set(["chicago", "nyc"]);

/** Whether the daily refresh checks this corner's source. False for Georgia and unknown slugs. */
export function refreshedSlug(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(SOURCES, slug)
    ? REFRESHED_SOURCES.has(SOURCES[slug as keyof typeof SOURCES])
    : false;
}

/** What one transaction read and wrote, from Convex's own counters (ctx.meta). */
const usage = v.object({
  documentsRead: v.number(),
  bytesRead: v.number(),
  documentsWritten: v.number(),
  bytesWritten: v.number(),
});

async function usageOf(ctx: QueryCtx) {
  const m = await ctx.meta.getTransactionMetrics();
  return {
    documentsRead: m.documentsRead.used,
    bytesRead: m.bytesRead.used,
    documentsWritten: m.documentsWritten.used,
    bytesWritten: m.bytesWritten.used,
  };
}

/**
 * The corner the refresh may write to: from a source it reads, settled (no first seed and no
 * snapshot staged), and still on the snapshot the run started from.
 */
async function refreshCorner(ctx: QueryCtx, slug: string, snapshotSha256?: string) {
  const meta = cornerMeta(slug);
  if (!REFRESHED_SOURCES.has(meta.source)) {
    throw new ConvexError(`the refresh never reads or writes "${slug}" (${meta.source})`);
  }
  const corner = await ctx.db
    .query("corners")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
  if (corner === null) throw new ConvexError(`no corner "${slug}" yet`);
  if (corner.staging === true || corner.pending !== undefined) {
    throw new ConvexError(`corner "${slug}" is being seeded; the refresh waits for the next run`);
  }
  if (snapshotSha256 !== undefined && corner.snapshotSha256 !== snapshotSha256) {
    throw new ConvexError(
      `corner "${slug}" moved to snapshot ${corner.snapshotSha256} during the run; nothing was written`,
    );
  }
  return { corner, meta };
}

/** At most this many keys per refreshOnFile call: one indexed lookup each. */
export const MAX_KEYS_PER_LOOKUP = 1000;

/**
 * Which of `sourceKeys` are on file at the corner, shown or hidden, by one by_source_key
 * lookup each: never a read of the corner's records. A key on file at another corner stops
 * the run. Also returns the snapshot the run is checked against and the corner's legs.
 */
export const refreshOnFile = internalQuery({
  args: { slug: v.string(), sourceKeys: v.array(v.string()) },
  returns: v.object({
    snapshotSha256: v.string(),
    legs: v.array(leg),
    onFile: v.array(v.string()),
    /** How many of them are hidden. */
    hidden: v.number(),
    /** How many records the corner shows, when its bake bound a count. */
    shown: v.optional(v.number()),
    usage,
  }),
  handler: async (ctx, args) => {
    if (args.sourceKeys.length > MAX_KEYS_PER_LOOKUP) {
      throw new ConvexError(`send at most ${MAX_KEYS_PER_LOOKUP} keys per call`);
    }
    const { corner, meta } = await refreshCorner(ctx, args.slug);
    const onFile: string[] = [];
    let hidden = 0;
    for (const sourceKey of args.sourceKeys) {
      const record = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) => q.eq("source", meta.source).eq("sourceKey", sourceKey))
        .unique();
      if (record === null) continue;
      if (record.cornerId !== corner._id) {
        throw new ConvexError(`record ${sourceKey} already belongs to another corner`);
      }
      onFile.push(sourceKey);
      if (record.removed) hidden++;
    }
    const shown = shownCount(corner);
    return {
      snapshotSha256: corner.snapshotSha256,
      legs: corner.legs,
      onFile,
      hidden,
      ...(shown === undefined ? {} : { shown }),
      usage: await usageOf(ctx),
    };
  },
});

/**
 * Inserts records the refresh found that are not on file, shown at once, in one transaction
 * with the corner's refresh count and changedAt, its window and its stored tally. Refuses the whole batch
 * when any key is already on file (inserts only), when the corner is being seeded or moved to
 * another snapshot, or when a row fails the seed's own checks.
 */
export const refreshRecords = internalMutation({
  args: {
    slug: v.string(),
    snapshotSha256: v.string(),
    /** The run's time, ISO: each record's addedAt. */
    at: v.string(),
    records: v.array(snapshotRecord),
  },
  returns: v.object({
    inserted: v.number(),
    tally: v.union(v.literal("added"), v.literal("dropped")),
    usage,
  }),
  handler: async (ctx, args) => {
    if (args.records.length > MAX_RECORDS_PER_CALL) {
      throw new ConvexError(`send at most ${MAX_RECORDS_PER_CALL} records per call`);
    }
    const { corner, meta } = await refreshCorner(ctx, args.slug, args.snapshotSha256);
    const problem = recordsProblem(args.records, {
      source: meta.source,
      sourceKind: meta.sourceKind,
      legIds: new Set(corner.legs.map((l) => l.legId)),
    });
    if (problem !== undefined) {
      const key = args.records[problem.index].sourceKey;
      throw new ConvexError(
        `record ${key === "" ? `#${problem.index + 1}` : key} of "${args.slug}" ${problem.reason}`,
      );
    }
    const inserted: Doc<"records">[] = [];
    let { windowStart, windowEnd } = corner;
    for (const r of args.records) {
      const existing = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) => q.eq("source", meta.source).eq("sourceKey", r.sourceKey))
        .unique();
      if (existing !== null) {
        throw new ConvexError(`record ${r.sourceKey} is already on file; nothing was written`);
      }
      const movementKey = movementKeyOf(r.vehicles);
      const id = await ctx.db.insert("records", {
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
        removed: false,
        addedAt: args.at,
      });
      const doc = await ctx.db.get("records", id);
      if (doc === null) throw new ConvexError(`record ${r.sourceKey} vanished while inserting`);
      inserted.push(doc);
      // The window is the bake's first and last record day (of the UTC time), so a late report of
      // an old crash can move its start as a new crash moves its end.
      const day = r.date.slice(0, 10);
      if (day < windowStart) windowStart = day;
      if (day > windowEnd) windowEnd = day;
    }
    const refresh = {
      ...corner.refresh,
      added: (corner.refresh?.added ?? 0) + inserted.length,
      ...(inserted.length > 0 ? { changedAt: args.at } : {}),
    };
    const widened = windowStart !== corner.windowStart || windowEnd !== corner.windowEnd;
    await ctx.db.patch("corners", corner._id, {
      refresh,
      windowStart,
      windowEnd,
      // Kept once, before the first change, so a discarding seed can put it back.
      ...(widened && corner.bakeWindow === undefined
        ? { bakeWindow: { windowStart: corner.windowStart, windowEnd: corner.windowEnd } }
        : {}),
    });
    const after = await ctx.db.get("corners", corner._id);
    if (after === null) throw new ConvexError(`corner "${args.slug}" vanished while refreshing`);
    const tally = await addToStoredTally(ctx, corner, after, inserted);
    return { inserted: inserted.length, tally, usage: await usageOf(ctx) };
  },
});

/**
 * Records how a run ended for one corner: `ok` sets checkedAt and clears any failure; a failure
 * is kept with its reason only when the run knew the reason. Skipped, writing nothing, when the
 * corner moved to another snapshot during the run.
 */
export const refreshChecked = internalMutation({
  args: {
    slug: v.string(),
    snapshotSha256: v.optional(v.string()),
    at: v.string(),
    ok: v.boolean(),
    reason: v.optional(v.string()),
  },
  returns: v.union(v.literal("written"), v.literal("skipped")),
  handler: async (ctx, args) => {
    const meta = cornerMeta(args.slug);
    if (!REFRESHED_SOURCES.has(meta.source)) {
      throw new ConvexError(`the refresh never reads or writes "${args.slug}" (${meta.source})`);
    }
    const corner = await cornerBySlug(ctx, args.slug);
    if (corner === null) return "skipped" as const;
    if (args.snapshotSha256 !== undefined && corner.snapshotSha256 !== args.snapshotSha256) {
      return "skipped" as const;
    }
    const before = corner.refresh ?? { added: 0 };
    const { failure, ...kept } = before;
    void failure;
    const refresh = args.ok
      ? { ...kept, checkedAt: args.at }
      : {
          ...before,
          failure: { at: args.at, ...(args.reason === undefined ? {} : { reason: args.reason }) },
        };
    await ctx.db.patch("corners", corner._id, { refresh });
    return "written" as const;
  },
});

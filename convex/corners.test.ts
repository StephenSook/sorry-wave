// Tests for the corner seed (convex/seed.ts) and the corner queries (convex/corners.ts). The
// NYC and Chicago rows below are copied word for word from the committed snapshots in
// data/snapshots. Georgia rows never enter the repo, so every Georgia row here is SYNTHETIC
// and says so in its sourceKey. Rooms and accounts are SYNTHETIC too.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { CHICAGO_DISCLAIMER, CHICAGO_CREDIT, NYC_CREDIT, OSM_CREDIT } from "../data/attribution";
import {
  CORNER_ARG_FIELDS,
  CORNER_CHECKS,
  cornerProblem,
  keyListSha256,
  keyListText,
  LEG_ID,
  MANEUVERS,
  RECORD_FIELDS,
  recordsProblem,
  VEHICLE_FIELDS,
} from "../data/record-checks.mjs";
import { streetOfLeg } from "../src/kernel/place";
import { maneuver, vehicle } from "./schema";
import { movementKeyOf, snapshotRecord, upsertCornerArgs } from "./seed";
import { scanShown, tallyOf, TALLY_VERSION } from "./tallies";
import { localDate } from "./localDate";

type Row = {
  sourceKey: string;
  date: string;
  x: number;
  y: number;
  collisionType: string | null;
  vehicles: {
    leg: string | null;
    maneuver:
      | "STRAIGHT"
      | "LEFT"
      | "RIGHT"
      | "U_TURN"
      | "STOPPED"
      | "LANE_CHANGE"
      | "BACKING"
      | "PARKED"
      | "OTHER";
    onRed?: boolean;
  }[];
  pedBike: boolean | null;
};

// Manifest sha256 values from data/snapshots/<slug>/manifest.json.
const SHA = {
  "nyc-atlantic-flatbush": "86354d0d66bb9c31482889835dfe5b652262dc1406b0fa3c418069cb16532710",
  "chi-halsted-roosevelt": "7748f1ebc4bdbd3782e37495af9053e2724c7b9542ed4e71374f96e2720c7b3b",
  "ga-chastain-frey": "42badfed6105fdeb3a82710a4acc511762cba54654a4db284ac0abd231217fbd",
  "ga-frey-skipspann": "7ae449b9938401db42b5055483537f8f59a747fb8bd3de154906295f8cabda79",
} as const;
type Slug = keyof typeof SHA;

// Legs and city from data/corners/<slug>.json; windows and retrieval times from the manifests.
const CORNER_FILES: Record<
  Slug,
  {
    city: string;
    windowStart: string;
    windowEnd: string;
    retrievedAt: string;
    legs: [string, string, number][];
  }
> = {
  "nyc-atlantic-flatbush": {
    city: "Brooklyn, NY",
    windowStart: "2012-07-03",
    windowEnd: "2026-12-04",
    retrievedAt: "2026-12-16T04:35:31Z",
    legs: [
      ["atlantic-se", "Atlantic Avenue", 117.0],
      ["flatbush-se", "Flatbush Avenue", 151.2],
      ["atlantic-nw", "Atlantic Avenue", 296.8],
      ["flatbush-nw", "Flatbush Avenue", 332.8],
    ],
  },
  "chi-halsted-roosevelt": {
    city: "Chicago, IL",
    windowStart: "2015-08-29",
    windowEnd: "2026-11-18",
    retrievedAt: "2026-12-16T04:39:52Z",
    legs: [
      ["roosevelt-e", "West Roosevelt Road", 89.1],
      ["halsted-s", "South Halsted Street", 178.8],
      ["roosevelt-w", "West Roosevelt Road", 268.8],
      ["halsted-n", "South Halsted Street", 359.1],
    ],
  },
  "ga-chastain-frey": {
    city: "Kennesaw, GA",
    windowStart: "2023-12-18",
    windowEnd: "2026-11-17",
    retrievedAt: "2026-12-16T01:12:30Z",
    legs: [
      ["chastain-e", "Chastain Road", 68.2],
      ["barrett-lakes-se", "Barrett Lakes Boulevard", 149.3],
      ["chastain-sw", "Chastain Road", 234.8],
      ["frey-nw", "Frey Road", 319.2],
    ],
  },
  "ga-frey-skipspann": {
    city: "Kennesaw, GA",
    windowStart: "2024-01-10",
    windowEnd: "2026-11-08",
    retrievedAt: "2026-12-16T01:12:30Z",
    legs: [
      ["frey-n", "Frey Road", 1.6],
      ["skip-spann-e", "Skip Spann Connector", 83.1],
      ["frey-sw", "Frey Road", 205.4],
    ],
  },
};

/** Three real rows from data/snapshots/nyc-atlantic-flatbush/records.json. */
const NYC_ROWS: Row[] = [
  {
    collisionType: null,
    date: "2012-07-03T21:05:00Z",
    pedBike: false,
    sourceKey: "a0e58c014a914bc6e91fa25e11c043d4",
    vehicles: [
      { leg: null, maneuver: "OTHER" },
      { leg: null, maneuver: "OTHER" },
    ],
    x: 1.98,
    y: -1.55,
  },
  {
    collisionType: null,
    date: "2016-09-11T22:04:00Z",
    pedBike: true,
    sourceKey: "6375e63e4c5b2d86d3065f0460d6c1b1",
    vehicles: [{ leg: "atlantic-nw", maneuver: "LEFT" }],
    x: 1.8,
    y: -1.82,
  },
  {
    collisionType: null,
    date: "2021-02-06T06:13:00Z",
    pedBike: false,
    sourceKey: "5133bc7766d9a8257f654a0e119e5c72",
    vehicles: [
      { leg: "atlantic-se", maneuver: "STRAIGHT" },
      { leg: null, maneuver: "OTHER" },
    ],
    x: 1.8,
    y: -1.82,
  },
];

/** The first three rows of data/snapshots/chi-halsted-roosevelt/records.json. */
const CHI_ROWS: Row[] = [
  {
    collisionType: "REAR END",
    date: "2015-08-29T19:50:00Z",
    pedBike: false,
    sourceKey:
      "bfba95b2d298ddef796d372999614f62eb9269e3c29b60f4a3ce6b0493b894769d2e6e6d7feb613af96da94bf0c84973c32319a7e214e455b96640dc73c5d699",
    vehicles: [
      { leg: "roosevelt-w", maneuver: "OTHER" },
      { leg: "roosevelt-w", maneuver: "STRAIGHT" },
      { leg: "roosevelt-w", maneuver: "STOPPED" },
    ],
    x: 6.86,
    y: 10.9,
  },
  {
    collisionType: "REAR END",
    date: "2015-09-24T04:00:00Z",
    pedBike: false,
    sourceKey:
      "c8234d80e2efd0cfc915ae0659ef8be240ee038aa446e73a093bb746092e797928a49cc881752ef7832a90c92dc49532c72d6f59a86cd8815813fd45c8f86cdb",
    vehicles: [
      { leg: "halsted-s", maneuver: "STRAIGHT" },
      { leg: "halsted-s", maneuver: "STRAIGHT" },
    ],
    x: 12.2,
    y: -24.99,
  },
  {
    collisionType: "TURNING",
    date: "2015-09-25T18:30:00Z",
    pedBike: false,
    sourceKey:
      "db699e1687e7bac60ee25258e890f3e86a1b39a23d176d7f478173b8a01d7a56cce4472fd5bc15559a4dd146e97b2eab1b86119eb6ac2852ac0a976bc951d6e6",
    vehicles: [
      { leg: "roosevelt-w", maneuver: "LEFT" },
      { leg: "roosevelt-w", maneuver: "STRAIGHT" },
    ],
    x: -4.72,
    y: 10.68,
  },
];

/** SYNTHETIC Georgia rows: invented for this test, not GDOT data. Dots only, no vehicles. */
const GA_SYNTHETIC_ROWS: Row[] = [1, 2].map((n) => ({
  collisionType: "SYNTHETIC",
  // 21:40 Eastern on the 15th, which is 02:40 UTC on the 16th: the page must show the 15th.
  date: `2025-0${n}-16T02:40:00Z`,
  pedBike: null,
  sourceKey: `synthetic-ga-${n}`,
  vehicles: [],
  x: n,
  y: -n,
}));

const ROWS: Record<Slug, Row[]> = {
  "nyc-atlantic-flatbush": NYC_ROWS,
  "chi-halsted-roosevelt": CHI_ROWS,
  "ga-chastain-frey": GA_SYNTHETIC_ROWS,
  "ga-frey-skipspann": [],
};

/**
 * The key list binding for `rows`, as scripts/seed-core.mjs computes it: node:crypto over the
 * shared keyListText. Convex checks it with Web Crypto, so every seed here also proves the two
 * hashes agree.
 */
function keyList(rows: Row[]) {
  const text = keyListText(rows.map((r) => r.sourceKey));
  return { rowCount: rows.length, keysSha256: createHash("sha256").update(text).digest("hex") };
}

/** upsertCorner arguments for a corner, bound to the key list of `rows` (the ones it seeds). */
function cornerArgs(slug: Slug, snapshotSha256: string = SHA[slug], rows: Row[] = ROWS[slug]) {
  const file = CORNER_FILES[slug];
  return {
    slug,
    city: file.city,
    radiusM: 40,
    legs: file.legs.map(([legId, name, bearingDeg]) => ({ legId, name, bearingDeg })),
    snapshotSha256,
    windowStart: file.windowStart,
    windowEnd: file.windowEnd,
    retrievedAt: file.retrievedAt,
    ...keyList(rows),
  };
}

/** The Georgia credit for the committed snapshots: the UTC date of their retrieved_at. */
const GA_CREDIT =
  "Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate.";

const newTest = () => convexTest(schema, modules);
type T = ReturnType<typeof newTest>;

/** One full seed of a corner, the way scripts/seed.mjs runs it. */
async function seed(t: T, slug: Slug, rows: Row[] = ROWS[slug], sha: string = SHA[slug]) {
  const corner = await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, sha, rows));
  const records = await t.mutation(internal.seed.upsertRecords, {
    slug,
    snapshotSha256: sha,
    fileSha256: sha,
    records: rows,
  });
  const finish = await t.mutation(internal.seed.finishRecords, {
    slug,
    snapshotSha256: sha,
    sourceKeys: rows.map((r) => r.sourceKey),
  });
  return { corner, records, finish };
}

/** A full seed in batches of 500 rows, as scripts/seed.mjs sends them. Returns the finish. */
async function seedInBatches(t: T, slug: Slug, rows: Row[], sha: string) {
  await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, sha, rows));
  for (let at = 0; at < rows.length; at += 500) {
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: sha,
      fileSha256: sha,
      records: rows.slice(at, at + 500),
    });
  }
  return await t.mutation(internal.seed.finishRecords, {
    slug,
    snapshotSha256: sha,
    sourceKeys: rows.map((r) => r.sourceKey),
  });
}

/** A snapshot row as corners.pile shows it, without the _id. */
/** A Chicago row as corners.pile shows it: its local Chicago date, never a time of day. */
/** A Chicago row as corners.pile sends it: the point, the local date and its vehicles' movements. */
function viewOf(row: Row) {
  const moved = row.vehicles
    .filter((v) => v.leg !== null && ["STRAIGHT", "LEFT", "RIGHT", "U_TURN"].includes(v.maneuver))
    .map((v) => `${v.leg}:${v.maneuver}`);
  const [movementKey, ...rest] = moved.filter((key, i) => moved.indexOf(key) === i);
  return {
    date: localDate(Date.parse(row.date), "America/Chicago"),
    x: row.x,
    y: row.y,
    collisionType: null,
    ...(movementKey === undefined ? {} : { movementKey }),
    ...(rest.length === 0 ? {} : { otherMovements: rest }),
  };
}

/** Pile records without their _id, for comparing values. */
function withoutIds<R extends { _id: unknown }>(records: R[] | undefined) {
  return records?.map(({ _id, ...values }) => (void _id, values));
}

async function allRecords(t: T) {
  return await t.run(async (ctx) => await ctx.db.query("records").collect());
}

/** Every corner and record document, _id and _creationTime included. */
async function allDocs(t: T) {
  return await t.run(async (ctx) => ({
    corners: await ctx.db.query("corners").collect(),
    records: await ctx.db.query("records").collect(),
  }));
}

async function cornerRow(t: T, slug: string) {
  return await t.run(
    async (ctx) =>
      await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique(),
  );
}

/** The sourceKeys a page can see: records not soft-deleted, sorted. */
async function shownKeys(t: T) {
  return (await allRecords(t))
    .filter((r) => !r.removed)
    .map((r) => r.sourceKey)
    .sort();
}

describe("seed.upsertCorner", () => {
  it("stores the title, sourceKind, judge door and credits for each corner", async () => {
    const t = newTest();
    for (const slug of Object.keys(SHA) as Slug[]) await seed(t, slug);
    const corners = await t.run(async (ctx) => await ctx.db.query("corners").collect());
    const bySlug = Object.fromEntries(corners.map((c) => [c.slug, c]));

    expect(bySlug["nyc-atlantic-flatbush"]).toMatchObject({
      title: "Atlantic Ave x Flatbush Ave",
      city: "Brooklyn, NY",
      sourceKind: "arrows",
      judgeDoor: false,
      radiusM: 40,
      snapshotSha256: SHA["nyc-atlantic-flatbush"],
      attribution: [NYC_CREDIT, OSM_CREDIT],
    });
    expect(bySlug["chi-halsted-roosevelt"]).toMatchObject({
      title: "Halsted St x Roosevelt Rd",
      city: "Chicago, IL",
      sourceKind: "arrows",
      judgeDoor: true,
      attribution: [CHICAGO_CREDIT, CHICAGO_DISCLAIMER, OSM_CREDIT],
    });
    expect(bySlug["ga-chastain-frey"]).toMatchObject({
      title: "Chastain Rd x Frey Rd",
      sourceKind: "dots",
      judgeDoor: false,
      attribution: [GA_CREDIT, OSM_CREDIT],
    });
    expect(bySlug["ga-frey-skipspann"]).toMatchObject({
      title: "Frey Rd x Skip Spann Connector",
      sourceKind: "dots",
      judgeDoor: false,
      attribution: [GA_CREDIT, OSM_CREDIT],
    });
    expect(corners.filter((c) => c.judgeDoor).map((c) => c.slug)).toEqual([
      "chi-halsted-roosevelt",
    ]);
    expect(bySlug["chi-halsted-roosevelt"].legs.map((l) => l.legId)).toEqual([
      "roosevelt-e",
      "halsted-s",
      "roosevelt-w",
      "halsted-n",
    ]);
  });

  it("refuses a retrievedAt that is not a UTC time to the second", async () => {
    const t = newTest();
    for (const retrievedAt of ["2026-12-16", "2026-12-16T01:12:30+05:00", "2026-02-30T00:00:00Z"]) {
      await expect(
        t.mutation(internal.seed.upsertCorner, { ...cornerArgs("ga-chastain-frey"), retrievedAt }),
      ).rejects.toThrow("retrievedAt");
    }
    expect(await cornerRow(t, "ga-chastain-frey")).toBeNull();
  });

  it("moves a new Georgia snapshot's credit onto the corner only in finishRecords", async () => {
    const t = newTest();
    await seed(t, "ga-chastain-frey");
    const next = "c".repeat(64);
    const staged = await t.mutation(internal.seed.upsertCorner, {
      ...cornerArgs("ga-chastain-frey", next),
      retrievedAt: "2027-01-05T03:00:00Z",
    });
    expect(staged.change).toBe("staged");
    expect((await cornerRow(t, "ga-chastain-frey"))?.attribution).toEqual([GA_CREDIT, OSM_CREDIT]);

    await t.mutation(internal.seed.upsertRecords, {
      slug: "ga-chastain-frey",
      snapshotSha256: next,
      fileSha256: next,
      records: GA_SYNTHETIC_ROWS,
    });
    await t.mutation(internal.seed.finishRecords, {
      slug: "ga-chastain-frey",
      snapshotSha256: next,
      sourceKeys: GA_SYNTHETIC_ROWS.map((r) => r.sourceKey),
    });
    expect((await cornerRow(t, "ga-chastain-frey"))?.attribution).toEqual([
      "Source: Georgia DOT Crash Data Dashboard, downloaded 2027-01-05. Locations are approximate.",
      OSM_CREDIT,
    ]);
  });

  it("refuses a slug that is not one of the four corners", async () => {
    const t = newTest();
    await expect(
      t.mutation(internal.seed.upsertCorner, {
        ...cornerArgs("nyc-atlantic-flatbush"),
        slug: "nowhere-at-all",
      }),
    ).rejects.toThrow('unknown corner slug "nowhere-at-all"');
  });

  it("reports unchanged on a second identical call and stages a snapshot that moves", async () => {
    const t = newTest();
    const first = await t.mutation(internal.seed.upsertCorner, cornerArgs("chi-halsted-roosevelt"));
    const second = await t.mutation(
      internal.seed.upsertCorner,
      cornerArgs("chi-halsted-roosevelt"),
    );
    const moved = await t.mutation(
      internal.seed.upsertCorner,
      cornerArgs("chi-halsted-roosevelt", "f".repeat(64)),
    );
    expect([first.change, second.change, moved.change]).toEqual([
      "inserted",
      "unchanged",
      "staged",
    ]);
    expect(new Set([first.cornerId, second.cornerId, moved.cornerId]).size).toBe(1);
    // The corner keeps its snapshot until finishRecords closes the new one.
    expect((await cornerRow(t, "chi-halsted-roosevelt"))?.snapshotSha256).toBe(
      SHA["chi-halsted-roosevelt"],
    );
  });
});

describe("seed.upsertCorner with createOnly", () => {
  // The seed sends createOnly when a corner's private records file is missing.
  it("leaves an existing corner and its rows untouched, even for another snapshot", async () => {
    const t = newTest();
    await seed(t, "ga-chastain-frey");
    const cornerBefore = await cornerRow(t, "ga-chastain-frey");
    const rowsBefore = await allRecords(t);

    const r = await t.mutation(internal.seed.upsertCorner, {
      ...cornerArgs("ga-chastain-frey", "b".repeat(64)),
      windowEnd: "2026-12-31",
      createOnly: true,
    });

    expect(r).toEqual({ cornerId: cornerBefore?._id, change: "skipped" });
    expect(await cornerRow(t, "ga-chastain-frey")).toEqual(cornerBefore);
    expect(await allRecords(t)).toEqual(rowsBefore);
  });

  it("still inserts a corner that does not exist yet, with no records, kept off the page", async () => {
    const t = newTest();
    const r = await t.mutation(internal.seed.upsertCorner, {
      ...cornerArgs("ga-frey-skipspann"),
      createOnly: true,
    });

    expect(r.change).toBe("inserted");
    expect((await cornerRow(t, "ga-frey-skipspann"))?.snapshotSha256).toBe(
      SHA["ga-frey-skipspann"],
    );
    expect(await allRecords(t)).toHaveLength(0);
    // Its records were never seeded, so the page treats it as unknown.
    expect(await t.query(api.corners.list, {})).toEqual([]);
    expect(await t.query(api.corners.pile, { slug: "ga-frey-skipspann" })).toBeNull();
  });
});

describe("seed.upsertRecords", () => {
  it("refuses a snapshot whose sha256 differs from its manifest, and writes nothing", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("nyc-atlantic-flatbush"));
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: SHA["nyc-atlantic-flatbush"],
        fileSha256: "e".repeat(64),
        records: NYC_ROWS,
      }),
    ).rejects.toThrow("does not match its manifest");
    expect(await allRecords(t)).toHaveLength(0);
  });

  it("refuses records from a snapshot other than the one the corner holds", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("nyc-atlantic-flatbush"));
    const other = "e".repeat(64);
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: other,
        fileSha256: other,
        records: NYC_ROWS,
      }),
    ).rejects.toThrow("was seeded from snapshot");
    expect(await allRecords(t)).toHaveLength(0);
  });

  it("refuses records for a corner that was never seeded", async () => {
    const t = newTest();
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: SHA["nyc-atlantic-flatbush"],
        fileSha256: SHA["nyc-atlantic-flatbush"],
        records: NYC_ROWS,
      }),
    ).rejects.toThrow('no corner "nyc-atlantic-flatbush"');
  });

  it("is idempotent by sourceKey: a second run adds no rows and changes none", async () => {
    const t = newTest();
    const first = await seed(t, "chi-halsted-roosevelt");
    const before = await allRecords(t);
    const second = await seed(t, "chi-halsted-roosevelt");
    const after = await allRecords(t);

    expect(first.records).toEqual({ inserted: 3, updated: 0, unchanged: 0 });
    expect(second.records).toEqual({ inserted: 0, updated: 0, unchanged: 3 });
    expect(second.finish).toEqual({ removed: 0, revealed: 0, active: 3, corner: "unchanged" });
    expect(second.corner.change).toBe("unchanged");
    expect(after).toEqual(before);
  });

  it("updates a changed row in place, keeping its id", async () => {
    const t = newTest();
    await seed(t, "nyc-atlantic-flatbush");
    const before = await allRecords(t);
    const moved = NYC_ROWS.map((r, i) => (i === 0 ? { ...r, x: 2.5 } : r));
    const again = await seed(t, "nyc-atlantic-flatbush", moved);
    const after = await allRecords(t);

    expect(again.records).toEqual({ inserted: 0, updated: 1, unchanged: 2 });
    expect(after.map((r) => r._id)).toEqual(before.map((r) => r._id));
    expect(after.find((r) => r.sourceKey === NYC_ROWS[0].sourceKey)?.x).toBe(2.5);
  });

  it("stores the crash time, source and movementKey of each row", async () => {
    const t = newTest();
    await seed(t, "chi-halsted-roosevelt");
    await seed(t, "nyc-atlantic-flatbush");
    const rows = await allRecords(t);
    const byKey = Object.fromEntries(rows.map((r) => [r.sourceKey, r]));

    const chiFirst = byKey[CHI_ROWS[0].sourceKey];
    expect(chiFirst.source).toBe("chicago");
    expect(chiFirst.occurredAt).toBe(Date.UTC(2015, 7, 29, 19, 50));
    // The first vehicle went OTHER, so the second (STRAIGHT) names the movement.
    expect(chiFirst.movementKey).toBe("roosevelt-w:STRAIGHT");
    expect(byKey[CHI_ROWS[2].sourceKey].movementKey).toBe("roosevelt-w:LEFT");
    expect(byKey[NYC_ROWS[0].sourceKey].source).toBe("nyc");
    expect(byKey[NYC_ROWS[0].sourceKey].movementKey).toBeUndefined();
    expect(byKey[NYC_ROWS[1].sourceKey].movementKey).toBe("atlantic-nw:LEFT");
    expect(rows.every((r) => r.removed === false)).toBe(true);
  });

  it("refuses vehicles on a Georgia dots corner, by the Georgia rule", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("ga-chastain-frey"));
    const withVehicle: Row = {
      ...GA_SYNTHETIC_ROWS[0],
      vehicles: [{ leg: "frey-nw", maneuver: "LEFT" }],
    };
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "ga-chastain-frey",
        snapshotSha256: SHA["ga-chastain-frey"],
        fileSha256: SHA["ga-chastain-frey"],
        records: [withVehicle],
      }),
    ).rejects.toThrow("Georgia (gdot) rows never have a movement");
  });

  it("refuses a vehicle on a leg the corner does not have", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("nyc-atlantic-flatbush"));
    const offCorner: Row = { ...NYC_ROWS[1], vehicles: [{ leg: "halsted-n", maneuver: "LEFT" }] };
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "nyc-atlantic-flatbush",
        snapshotSha256: SHA["nyc-atlantic-flatbush"],
        fileSha256: SHA["nyc-atlantic-flatbush"],
        records: [offCorner],
      }),
    ).rejects.toThrow('unknown leg "halsted-n"');
  });

  it("refuses more than 500 rows in one call", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("ga-chastain-frey"));
    const many: Row[] = Array.from({ length: 501 }, (_, i) => ({
      ...GA_SYNTHETIC_ROWS[0],
      sourceKey: `synthetic-ga-many-${i}`,
    }));
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "ga-chastain-frey",
        snapshotSha256: SHA["ga-chastain-frey"],
        fileSha256: SHA["ga-chastain-frey"],
        records: many,
      }),
    ).rejects.toThrow("at most 500 records");
  });

  it("refuses a date that is not a UTC timestamp", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs("ga-chastain-frey"));
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug: "ga-chastain-frey",
        snapshotSha256: SHA["ga-chastain-frey"],
        fileSha256: SHA["ga-chastain-frey"],
        records: [{ ...GA_SYNTHETIC_ROWS[0], date: "15 Jan 2025" }],
      }),
    ).rejects.toThrow("bad date");
  });
});

describe("seed: the pre-check refuses every row the mutation refuses", () => {
  const slug = "chi-halsted-roosevelt";
  const legIds = new Set(CORNER_FILES[slug].legs.map(([legId]) => legId));
  const precheck = (row: unknown) =>
    recordsProblem([row], { source: "chicago", sourceKind: "arrows", legIds });
  /** Sends one row to seed:upsertRecords on a fresh corner; resolves with what was written. */
  async function send(row: unknown) {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug));
    const result = await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: SHA[slug],
      fileSha256: SHA[slug],
      records: [row as Row],
    });
    return { result, rows: await allRecords(t) };
  }

  it("accepts the unbroken row in both", async () => {
    expect(precheck(CHI_ROWS[1])).toBeUndefined();
    expect((await send(CHI_ROWS[1])).result.inserted).toBe(1);
  });

  it("checks the same fields and maneuvers the validators name", () => {
    // When this fails, a validator changed: change recordsProblem to match, then these lists.
    expect(Object.keys(snapshotRecord.fields)).toEqual([...RECORD_FIELDS]);
    expect(Object.keys(vehicle.fields)).toEqual([...VEHICLE_FIELDS]);
    expect(vehicle.fields.onRed.isOptional).toBe("optional");
    expect(maneuver.members.map((m) => m.value)).toEqual([...MANEUVERS]);
  });

  // Each case breaks one field of a committed Chicago row; the broken values are SYNTHETIC.
  it.each([
    ["vehicles null", { vehicles: null }],
    ["vehicles that are an object", { vehicles: {} }],
    ["a vehicle that is null", { vehicles: [null] }],
    ["a vehicle missing maneuver", { vehicles: [{ leg: "halsted-s" }] }],
    ["an unknown maneuver", { vehicles: [{ leg: "halsted-s", maneuver: "DRIFTING" }] }],
    ["a vehicle missing leg", { vehicles: [{ maneuver: "LEFT" }] }],
    ["a leg that is a number", { vehicles: [{ leg: 3, maneuver: "LEFT" }] }],
    ["onRed that is not a boolean", { vehicles: [{ leg: null, maneuver: "LEFT", onRed: "y" }] }],
    ["a vehicle field the schema lacks", { vehicles: [{ leg: null, maneuver: "LEFT", n: 1 }] }],
    ["sourceKey that is not a string", { sourceKey: 7 }],
    ["date that is not a string", { date: 1440877800000 }],
    ["x that is not a number", { x: "6.86" }],
    ["collisionType that is a number", { collisionType: 4 }],
    ["pedBike that is a string", { pedBike: "no" }],
    ["pedBike missing", { pedBike: undefined }],
    ["a row field the schema lacks", { note: "synthetic" }],
  ])("refuses %s in the pre-check and in the mutation", async (_name, change) => {
    const row = { ...CHI_ROWS[1], ...change };
    expect(precheck(row)).toBeDefined();
    await expect(send(row)).rejects.toThrow();
  });
});

describe("seed: a Georgia row never carries a movement", () => {
  const slug = "ga-chastain-frey";
  const legId = CORNER_FILES[slug].legs[0][0];
  const legIds = new Set(CORNER_FILES[slug].legs.map(([id]) => id));
  const REASON =
    "carries a vehicle or a movementKey, but Georgia (gdot) rows never have a movement";
  // SYNTHETIC: a Georgia row with a vehicle on a real leg, which would give it a movement.
  const withVehicle: Row = {
    ...GA_SYNTHETIC_ROWS[0],
    vehicles: [{ leg: legId, maneuver: "LEFT" }],
  };
  const withMovementKey = { ...GA_SYNTHETIC_ROWS[0], movementKey: `${legId}:LEFT` };

  it.each(["arrows", "dots"] as const)(
    "refuses a vehicle in the pre-check whatever the corner's sourceKind (%s)",
    (sourceKind) => {
      expect(recordsProblem([withVehicle], { source: "gdot", sourceKind, legIds })).toEqual({
        index: 0,
        reason: REASON,
      });
      // The same row from another source, on an arrows corner, is fine.
      expect(
        recordsProblem([withVehicle], { source: "chicago", sourceKind: "arrows", legIds }),
      ).toBeUndefined();
    },
  );

  it("still refuses a vehicle on a dots corner of any other source", () => {
    expect(recordsProblem([withVehicle], { source: "nyc", sourceKind: "dots", legIds })).toEqual({
      index: 0,
      reason: "has vehicles, but this is a dots corner",
    });
  });

  it("refuses a movementKey field in the pre-check", () => {
    expect(
      recordsProblem([withMovementKey], { source: "gdot", sourceKind: "dots", legIds }),
    ).toEqual({ index: 0, reason: REASON });
  });

  it("refuses both in the mutation, and writes nothing", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug));
    const send = (row: unknown) =>
      t.mutation(internal.seed.upsertRecords, {
        slug,
        snapshotSha256: SHA[slug],
        fileSha256: SHA[slug],
        records: [row as Row],
      });
    await expect(send(withVehicle)).rejects.toThrow(`"${slug}" ${REASON}`);
    await expect(send(withMovementKey)).rejects.toThrow();
    expect(await allRecords(t)).toEqual([]);
  });
});

describe("seed: the corner pre-check refuses every corner the mutation refuses", () => {
  const good = cornerArgs("ga-chastain-frey");
  type CornerArgs = typeof good;
  const [legA, legB] = good.legs;
  /** The name of the first CORNER_CHECKS entry that refuses `corner`, or undefined. */
  const failingCheck = (corner: Record<string, unknown>) =>
    CORNER_CHECKS.find((c) => c.problem(corner) !== undefined)?.name;

  // Each case plants one bad value (SYNTHETIC) and names the check it must trip.
  const cases: [string, string, Record<string, unknown>][] = [
    ["fields", "a field upsertCorner does not accept", { note: "synthetic" }],
    ["fields", "a misspelt field", { radius: 40 }],
    ["slug", "a slug that is not a corner", { slug: "nowhere-at-all" }],
    ["snapshotSha256", "a snapshotSha256 in upper case", { snapshotSha256: "A".repeat(64) }],
    ["snapshotSha256", "a snapshotSha256 one character short", { snapshotSha256: "a".repeat(63) }],
    ["retrievedAt", "a retrievedAt with no time", { retrievedAt: "2026-12-16" }],
    ["retrievedAt", "a retrievedAt off UTC", { retrievedAt: "2026-12-16T01:12:30+05:00" }],
    ["retrievedAt", "a retrievedAt on 30 February", { retrievedAt: "2026-02-30T00:00:00Z" }],
    ["retrievedAt", "a retrievedAt that is a number", { retrievedAt: 1765847550000 }],
    ["window days", "a windowStart that is a month", { windowStart: "2023-12" }],
    ["window days", "a windowEnd in words", { windowEnd: "17 Nov 2026" }],
    // Days the calendar lacks: the count line would show the wrong month for these, or none.
    ["window days", "a windowStart on 31 February", { windowStart: "2026-02-31" }],
    ["window days", "a windowEnd in month 13", { windowEnd: "2026-13-01" }],
    ["window days", "a windowStart on day 00", { windowStart: "2023-12-00" }],
    ["window days", "a windowStart on 29 February 2025", { windowStart: "2025-02-29" }],
    ["window order", "a window that ends before it starts", { windowEnd: "2023-12-17" }],
    ["radiusM", "a radius of zero", { radiusM: 0 }],
    ["radiusM", "a negative radius", { radiusM: -40 }],
    ["radiusM", "a radius that is text", { radiusM: "40" }],
    // The count line says "within 40 m" and refuses a radius that is not whole.
    ["radiusM", "a radius that is not a whole number", { radiusM: 40.5 }],
    ["city", "an empty city", { city: "" }],
    ["city", "a city that is missing", { city: undefined }],
    ["legs list", "no legs", { legs: [] }],
    ["legs list", "legs that are not a list", { legs: legA }],
    ["leg fields", "a leg with no name", { legs: [{ legId: "syn-a", bearingDeg: 1 }] }],
    ["leg fields", "a leg whose bearing is text", { legs: [{ ...legA, bearingDeg: "68" }] }],
    ["leg fields", "a leg field the server lacks", { legs: [{ ...legA, lanes: 2 }] }],
    ["legIds", "two legs with one legId", { legs: [legA, { ...legB, legId: legA.legId }] }],
    ["legIds", "an empty legId", { legs: [{ ...legA, legId: "" }, legB] }],
    // streetOfLeg throws on these, so the text line's YES would stop before it replies.
    [
      "legId compass",
      "a legId with no compass suffix",
      { legs: [{ ...legA, legId: "chastain-east" }, legB] },
    ],
    ["legId compass", "a legId in upper case", { legs: [{ ...legA, legId: "Chastain-E" }, legB] }],
    ["legId compass", "a legId with no street", { legs: [{ ...legA, legId: "-e" }, legB] }],
    [
      "key list",
      "no key list on a call that sends records",
      { rowCount: undefined, keysSha256: undefined },
    ],
    ["key list", "a rowCount without its keysSha256", { keysSha256: undefined }],
    ["key list", "a negative rowCount", { rowCount: -1 }],
    ["key list", "a rowCount that is not whole", { rowCount: 1.5 }],
    ["key list", "a rowCount above the key list limit", { rowCount: 8193 }],
    ["key list", "a keysSha256 in upper case", { keysSha256: "A".repeat(64) }],
    ["createOnly", "a createOnly that is text", { createOnly: "yes" }],
    ["createOnly", "a createOnly that is a number", { createOnly: 1 }],
  ];

  it("checks the same top-level fields upsertCorner's validator names", () => {
    // When this fails, upsertCorner's arguments changed: change CORNER_ARG_FIELDS to match.
    expect(Object.keys(upsertCornerArgs)).toEqual([...CORNER_ARG_FIELDS]);
  });

  it("accepts the unbroken corner in both", async () => {
    expect(cornerProblem(good)).toBeUndefined();
    const t = newTest();
    expect((await t.mutation(internal.seed.upsertCorner, good)).change).toBe("inserted");
  });

  it("accepts a window that starts on 29 February of a leap year in both", async () => {
    const leap = { ...good, windowStart: "2024-02-29" };
    expect(cornerProblem(leap)).toBeUndefined();
    const t = newTest();
    expect((await t.mutation(internal.seed.upsertCorner, leap)).change).toBe("inserted");
  });

  it("accepts a createOnly corner with no key list in both", async () => {
    const createOnly = { ...good, rowCount: undefined, keysSha256: undefined, createOnly: true };
    expect(cornerProblem(createOnly)).toBeUndefined();
    const t = newTest();
    expect((await t.mutation(internal.seed.upsertCorner, createOnly)).change).toBe("inserted");
  });

  it("hashes a key list the same way in Convex as the seed scripts do", async () => {
    const keys = ["b", "a", 'c"d', "é"];
    expect(keyListText(keys)).toBe('["a","b","c\\"d","é"]');
    expect(await keyListSha256(keys)).toBe(
      createHash("sha256").update(keyListText(keys)).digest("hex"),
    );
  });

  it("accepts a leg id only when streetOfLeg can read its street", () => {
    for (const suffix of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
      const legId = `barrett-lakes-${suffix}`;
      expect([legId, LEG_ID.test(legId), streetOfLeg(legId)]).toEqual([
        legId,
        true,
        "barrett-lakes",
      ]);
    }
    for (const legId of [
      "chastain-east",
      "chastain",
      "chastain-e-",
      "Chastain-E",
      "chastain-north",
    ]) {
      expect([legId, LEG_ID.test(legId)]).toEqual([legId, false]);
      expect(() => streetOfLeg(legId)).toThrow(/compass suffix/);
    }
    // streetOfLeg reads "" from "-e" without throwing; the check refuses it all the same.
    expect(LEG_ID.test("-e")).toBe(false);
  });

  it("plants a bad value for every check in the shared table", () => {
    expect(new Set(cases.map(([check]) => check))).toEqual(
      new Set(CORNER_CHECKS.map((c) => c.name)),
    );
  });

  it.each(cases)("%s: refuses %s in the pre-check and in the mutation", async (check, _, bad) => {
    const corner = { ...good, ...bad };
    expect(failingCheck(corner)).toBe(check);
    expect(cornerProblem(corner)).toBeDefined();
    const t = newTest();
    await expect(t.mutation(internal.seed.upsertCorner, corner as CornerArgs)).rejects.toThrow();
    expect(await cornerRow(t, corner.slug as string)).toBeNull();
  });
});

describe("seed.finishRecords", () => {
  it("soft-deletes rows the snapshot no longer has, and a later seed restores them", async () => {
    const t = newTest();
    await seed(t, "chi-halsted-roosevelt");
    // A shorter file is another snapshot, with its own sha256 (SYNTHETIC) and key list.
    const SHORTER = "e".repeat(64);
    const shorter = await seed(t, "chi-halsted-roosevelt", CHI_ROWS.slice(0, 2), SHORTER);
    expect(shorter.finish).toEqual({ removed: 1, revealed: 0, active: 2, corner: "updated" });
    const dropped = (await allRecords(t)).find((r) => r.sourceKey === CHI_ROWS[2].sourceKey);
    expect(dropped?.removed).toBe(true);

    // The upsert keeps the dropped row hidden; finishRecords shows it again.
    const restored = await seed(t, "chi-halsted-roosevelt");
    expect(restored.records).toEqual({ inserted: 0, updated: 0, unchanged: 3 });
    expect(restored.finish).toEqual({ removed: 0, revealed: 1, active: 3, corner: "updated" });
    expect((await allRecords(t)).every((r) => !r.removed)).toBe(true);
  });

  it("refuses a re-run that finishes with fewer keys than the snapshot holds, changing nothing", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    const [a, b] = CHI_ROWS;
    await seed(t, slug, [a, b]);
    const before = await allDocs(t);
    // Another seed of the same snapshot starts, sends no batch, and finishes with key A only.
    const again = await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, SHA[slug], [a, b]));
    expect(again.change).toBe("unchanged");
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: SHA[slug],
        sourceKeys: [a.sourceKey],
      }),
    ).rejects.toThrow(
      `sourceKeys hold 1 key(s), but snapshot ${SHA[slug]} of "${slug}" has 2; nothing was written`,
    );
    expect(await allDocs(t)).toEqual(before);
  });

  it("refuses a re-run whose keys differ from the snapshot's, even at the same count", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    const [a, b, c] = CHI_ROWS;
    await seed(t, slug, [a, b]);
    const before = await allDocs(t);
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: SHA[slug],
        sourceKeys: [a.sourceKey, c.sourceKey],
      }),
    ).rejects.toThrow(
      `sourceKeys are not the key list of snapshot ${SHA[slug]} of "${slug}"; nothing was written`,
    );
    expect(await allDocs(t)).toEqual(before);
  });

  it("refuses to finish a corner with no key list bound to its snapshot, then binds it on re-run", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    await seed(t, slug);
    // A corner stored before the binding existed: the same corner without its key list.
    await t.run(async (ctx) => {
      const corner = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (corner === null) throw new Error("no corner");
      await ctx.db.patch("corners", corner._id, { rowCount: undefined, keysSha256: undefined });
    });
    const before = await allDocs(t);
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: SHA[slug],
        sourceKeys: CHI_ROWS.map((r) => r.sourceKey),
      }),
    ).rejects.toThrow(
      `snapshot ${SHA[slug]} of "${slug}" has no key list bound to it: run seed:upsertCorner first`,
    );
    expect(await allDocs(t)).toEqual(before);

    // A full seed binds it (once, as a changed snapshot), and the next one writes nothing new.
    const bound = await seed(t, slug);
    expect(bound.corner.change).toBe("staged");
    expect(bound.finish).toEqual({ removed: 0, revealed: 0, active: 3, corner: "updated" });
    expect((await cornerRow(t, slug))?.rowCount).toBe(3);
    const settled = await allDocs(t);
    const again = await seed(t, slug);
    expect(again.corner.change).toBe("unchanged");
    expect(await allDocs(t)).toEqual(settled);
  });

  it("refuses a shorter key list for a snapshot the corner holds, so no row can be hidden", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    const [a, b] = CHI_ROWS;
    await seed(t, slug);
    const before = await allDocs(t);
    // The same snapshot sent again bound to [A, B] only, as a deploy-key caller could.
    await expect(
      t.mutation(internal.seed.upsertCorner, cornerArgs(slug, SHA[slug], [a, b])),
    ).rejects.toThrow(
      `snapshot ${SHA[slug]} of "${slug}" is already bound to a different key list; nothing was written`,
    );
    expect(await allDocs(t)).toEqual(before);
    // The rest of the attempt: A and B are sent, then a finish with [A, B]. Row C stays shown.
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: SHA[slug],
      fileSha256: SHA[slug],
      records: [a, b],
    });
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: SHA[slug],
        sourceKeys: [a.sourceKey, b.sourceKey],
      }),
    ).rejects.toThrow("sourceKeys hold 2 key(s)");
    expect(await allDocs(t)).toEqual(before);
    expect((await t.query(api.corners.live, { slug }))?.recordsTotal).toBe(3);
  });

  it("refuses a different key list for a snapshot that is only pending, changing nothing", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    const NEXT = "a".repeat(64);
    await seed(t, slug);
    // NEXT is staged in `pending`, bound to all three keys; the corner still shows its own sha.
    expect((await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT))).change).toBe(
      "staged",
    );
    const before = await allDocs(t);
    await expect(
      t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT, CHI_ROWS.slice(0, 2))),
    ).rejects.toThrow(
      `snapshot ${NEXT} of "${slug}" is already bound to a different key list; nothing was written`,
    );
    expect(await allDocs(t)).toEqual(before);
  });

  it("still stages a different sha with its own key list", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    await seed(t, slug);
    const shorter = await seed(t, slug, CHI_ROWS.slice(0, 2), "a".repeat(64));
    expect(shorter.corner.change).toBe("staged");
    expect(shorter.finish).toEqual({ removed: 1, revealed: 0, active: 2, corner: "updated" });
  });

  it("refuses to finish a snapshot staged with a leg id that has no compass suffix", async () => {
    const slug = "chi-halsted-roosevelt";
    const NEXT = "a".repeat(64);
    // Writes a bad leg id (SYNTHETIC) straight to the table, as a seed staged before the legId
    // compass check could have left it: in `pending`, or on a corner not yet revealed.
    const plantLeg = (t: T, where: "pending" | "corner") =>
      t.run(async (ctx) => {
        const corner = await ctx.db
          .query("corners")
          .withIndex("by_slug", (q) => q.eq("slug", slug))
          .unique();
        if (corner === null) throw new Error("no corner");
        const bad = (legs: typeof corner.legs) =>
          legs.map((l, i) => (i === 0 ? { ...l, legId: "roosevelt-east" } : l));
        if (where === "corner") {
          await ctx.db.patch("corners", corner._id, { legs: bad(corner.legs) });
          return;
        }
        if (corner.pending === undefined) throw new Error("nothing pending");
        const pending = { ...corner.pending, legs: bad(corner.pending.legs) };
        await ctx.db.patch("corners", corner._id, { pending });
      });
    const stage = async (t: T, sha: string) => {
      await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, sha));
      await t.mutation(internal.seed.upsertRecords, {
        slug,
        snapshotSha256: sha,
        fileSha256: sha,
        records: CHI_ROWS,
      });
    };
    const finish = (t: T, sha: string) =>
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: sha,
        sourceKeys: CHI_ROWS.map((r) => r.sourceKey),
      });

    // A new snapshot staged on a corner that already shows one: the shown one stays.
    const t = newTest();
    await seed(t, slug);
    await stage(t, NEXT);
    await plantLeg(t, "pending");
    const before = await allDocs(t);
    await expect(finish(t, NEXT)).rejects.toThrow(
      `snapshot ${NEXT} of "${slug}" has a leg id without a compass suffix`,
    );
    expect(await allDocs(t)).toEqual(before);
    expect((await cornerRow(t, slug))?.snapshotSha256).toBe(SHA[slug]);

    // A first seed: the corner stays hidden.
    const first = newTest();
    await stage(first, SHA[slug]);
    await plantLeg(first, "corner");
    const hidden = await allDocs(first);
    await expect(finish(first, SHA[slug])).rejects.toThrow("has a leg id without a compass suffix");
    expect(await allDocs(first)).toEqual(hidden);
    expect((await cornerRow(first, slug))?.staging).toBe(true);
  });

  it("binds a legacy corner once, after which an identical run writes no document", async () => {
    const limits = { documentsWritten: 16_000 };
    const t = convexTest({ schema, modules, transactionLimits: limits });
    const slug = "chi-halsted-roosevelt";
    await seed(t, slug);
    // A corner stored before the binding existed: no key list on it or in `pending`.
    await t.run(async (ctx) => {
      const corner = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (corner === null) throw new Error("no corner");
      await ctx.db.patch("corners", corner._id, { rowCount: undefined, keysSha256: undefined });
    });
    const bound = await seed(t, slug);
    expect(bound.corner.change).toBe("staged");
    expect((await cornerRow(t, slug))?.keysSha256).toMatch(/^[0-9a-f]{64}$/);
    const settled = await allDocs(t);
    limits.documentsWritten = 0;
    const again = await seed(t, slug);
    expect(again.corner.change).toBe("unchanged");
    expect(again.finish).toEqual({ removed: 0, revealed: 0, active: 3, corner: "unchanged" });
    expect(await allDocs(t)).toEqual(settled);
  });

  it("refuses a key list with rows that were never seeded", async () => {
    const t = newTest();
    // An earlier snapshot (SYNTHETIC sha256) held only the first row.
    await seed(t, "chi-halsted-roosevelt", CHI_ROWS.slice(0, 1), "e".repeat(64));
    // This snapshot is bound to all three keys; only the first row is staged for it.
    await t.mutation(internal.seed.upsertCorner, cornerArgs("chi-halsted-roosevelt"));
    await t.mutation(internal.seed.upsertRecords, {
      slug: "chi-halsted-roosevelt",
      snapshotSha256: SHA["chi-halsted-roosevelt"],
      fileSha256: SHA["chi-halsted-roosevelt"],
      records: CHI_ROWS.slice(0, 1),
    });
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug: "chi-halsted-roosevelt",
        snapshotSha256: SHA["chi-halsted-roosevelt"],
        sourceKeys: CHI_ROWS.map((r) => r.sourceKey),
      }),
    ).rejects.toThrow("2 snapshot record(s) were never seeded");
  });

  it("refuses to finish when the records it would show differ from the key count", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    await seed(t, slug);
    // SYNTHETIC corruption: a second shown record under one of the corner's keys, from another
    // source, so the corner would show 4 records for a 3-key snapshot.
    await t.run(async (ctx) => {
      const [first] = await ctx.db.query("records").collect();
      const { _id, _creationTime, ...fields } = first;
      void _id;
      void _creationTime;
      await ctx.db.insert("records", { ...fields, source: "nyc" });
    });
    const before = await allRecords(t);
    await expect(
      t.mutation(internal.seed.finishRecords, {
        slug,
        snapshotSha256: SHA[slug],
        sourceKeys: CHI_ROWS.map((r) => r.sourceKey),
      }),
    ).rejects.toThrow("finishing would show 4 records, not the snapshot's 3; nothing was written");
    expect(await allRecords(t)).toEqual(before);
  });
});

describe("seed: an identical re-run writes nothing", () => {
  it.each(["nyc-atlantic-flatbush", "chi-halsted-roosevelt"] as const)(
    "%s: a second seed of the same snapshot reports every row unchanged and writes no document",
    async (slug) => {
      // convex-test reads this object at the start of every transaction, so lowering it later
      // applies to every mutation after that.
      const limits = { documentsWritten: 16_000 };
      const t = convexTest({ schema, modules, transactionLimits: limits });
      await seed(t, slug);
      const everything = async () =>
        await t.run(async (ctx) => ({
          corners: await ctx.db.query("corners").collect(),
          records: await ctx.db.query("records").collect(),
        }));
      const before = await everything();

      limits.documentsWritten = 0;
      // Positive control: with the limit at zero, a mutation that writes one document fails.
      await expect(
        t.mutation(internal.seed.upsertCorner, cornerArgs(slug, "d".repeat(64))),
      ).rejects.toThrow("Wrote too many documents in a single function execution (limit: 0)");

      const again = await seed(t, slug);
      const n = ROWS[slug].length;
      expect(again.corner.change).toBe("unchanged");
      expect(again.records).toEqual({ inserted: 0, updated: 0, unchanged: n });
      expect(again.finish).toEqual({ removed: 0, revealed: 0, active: n, corner: "unchanged" });
      // Every document, _id and _creationTime included, is exactly as it was.
      expect(await everything()).toEqual(before);
    },
  );

  it("still writes a row whose values changed, and only that row", async () => {
    const limits = { documentsWritten: 16_000 };
    const t = convexTest({ schema, modules, transactionLimits: limits });
    const slug = "nyc-atlantic-flatbush";
    await seed(t, slug);
    // SYNTHETIC: one row moved. Staging writes it once and finishing writes it once more.
    const moved = NYC_ROWS.map((r, i) => (i === 0 ? { ...r, x: 2.5 } : r));
    limits.documentsWritten = 1;
    const again = await seed(t, slug, moved);
    expect(again.records).toEqual({ inserted: 0, updated: 1, unchanged: NYC_ROWS.length - 1 });
    expect(again.finish).toEqual({
      removed: 0,
      revealed: 0,
      active: NYC_ROWS.length,
      corner: "unchanged",
    });
    expect((await allRecords(t)).find((r) => r.sourceKey === NYC_ROWS[0].sourceKey)?.x).toBe(2.5);
  });
});

describe("seed: a new snapshot is all or nothing", () => {
  const slug = "chi-halsted-roosevelt";
  const NEXT = "a".repeat(64);
  /** SYNTHETIC: a Chicago row moved onto a leg the corner does not have, under a new key. */
  const badRow: Row = {
    ...CHI_ROWS[2],
    sourceKey: "synthetic-bad-leg",
    vehicles: [{ leg: "nowhere", maneuver: "LEFT" }],
  };

  it("leaves the corner on its old snapshot and rows when a batch fails midway", async () => {
    const t = newTest();
    await seed(t, slug, CHI_ROWS.slice(0, 2));
    const oldKeys = CHI_ROWS.slice(0, 2)
      .map((r) => r.sourceKey)
      .sort();

    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT));
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: NEXT,
      fileSha256: NEXT,
      records: [CHI_ROWS[2]],
    });
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug,
        snapshotSha256: NEXT,
        fileSha256: NEXT,
        records: [badRow],
      }),
    ).rejects.toThrow('unknown leg "nowhere"');
    // finishRecords never runs.

    expect((await cornerRow(t, slug))?.snapshotSha256).toBe(SHA[slug]);
    expect(await shownKeys(t)).toEqual(oldKeys);
    expect((await t.query(api.corners.pile, { slug }))?.records).toHaveLength(2);
  });

  it("converges when the seed runs again with good data", async () => {
    const t = newTest();
    await seed(t, slug, CHI_ROWS.slice(0, 2));
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT));
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: NEXT,
      fileSha256: NEXT,
      records: [CHI_ROWS[2]],
    });

    const rerun = await seed(t, slug, CHI_ROWS, NEXT);
    expect(rerun.corner.change).toBe("unchanged");
    expect(rerun.records).toEqual({ inserted: 0, updated: 0, unchanged: 3 });
    expect(rerun.finish).toEqual({ removed: 0, revealed: 1, active: 3, corner: "updated" });
    const corner = await cornerRow(t, slug);
    expect(corner?.snapshotSha256).toBe(NEXT);
    expect(corner?.pending).toBeUndefined();
    expect(await shownKeys(t)).toEqual(CHI_ROWS.map((r) => r.sourceKey).sort());

    const again = await seed(t, slug, CHI_ROWS, NEXT);
    expect(again.corner.change).toBe("unchanged");
    expect(again.finish).toEqual({ removed: 0, revealed: 0, active: 3, corner: "unchanged" });
  });

  it("keeps every shown record's values until finishRecords, then shows the new ones", async () => {
    const t = newTest();
    await seed(t, slug);
    const pileBefore = await t.query(api.corners.pile, { slug });
    const liveBefore = await t.query(api.corners.live, { slug });

    // NEXT changes every value a snapshot sets on the first row and adds a row. SYNTHETIC values.
    const changed: Row = {
      ...CHI_ROWS[0],
      date: "2016-01-02T03:04:05Z",
      x: 20,
      y: -20,
      collisionType: "SYNTHETIC",
      vehicles: [{ leg: "halsted-n", maneuver: "RIGHT", onRed: true }],
      pedBike: true,
    };
    const added: Row = { ...CHI_ROWS[2], sourceKey: "synthetic-added", x: 3, y: 3 };
    const next = [changed, CHI_ROWS[1], CHI_ROWS[2], added];

    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT, next));
    const first = await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: NEXT,
      fileSha256: NEXT,
      records: [changed, added],
    });
    expect(first).toEqual({ inserted: 1, updated: 1, unchanged: 0 });
    // The seed stops here: every shown value, not only every key, is still the old snapshot's.
    expect((await t.query(api.corners.pile, { slug }))?.records).toEqual(pileBefore?.records);
    expect(await t.query(api.corners.live, { slug })).toEqual(liveBefore);
    expect((await cornerRow(t, slug))?.snapshotSha256).toBe(SHA[slug]);

    const rerun = await seed(t, slug, next, NEXT);
    expect(rerun.records).toEqual({ inserted: 0, updated: 1, unchanged: 3 });
    expect(rerun.finish).toEqual({ removed: 0, revealed: 1, active: 4, corner: "updated" });
    const pileAfter = await t.query(api.corners.pile, { slug });
    expect(pileAfter?.corner.snapshotSha256).toBe(NEXT);
    expect(withoutIds(pileAfter?.records)).toEqual(
      [...next].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map(viewOf),
    );
    expect((await allRecords(t)).every((r) => r.staged === undefined)).toBe(true);
  });

  it("sends nothing of a staged snapshot's corner fields before finishRecords", async () => {
    const t = newTest();
    await seed(t, slug);
    const before = await t.query(api.corners.pile, { slug });

    // NEXT also drops a leg, so the staged corner differs in more than its sha256.
    const withNext = cornerArgs(slug, NEXT);
    const fewerLegs = { ...withNext, legs: withNext.legs.slice(1) };
    expect((await t.mutation(internal.seed.upsertCorner, fewerLegs)).change).toBe("staged");
    expect((await cornerRow(t, slug))?.pending?.snapshotSha256).toBe(NEXT);

    const during = await t.query(api.corners.pile, { slug });
    expect(during).toEqual(before);
    expect(during?.corner).not.toHaveProperty("pending");
  });

  it("finishes the largest corner in one mutation, writing each record at most once", async () => {
    // As many SYNTHETIC rows as the largest committed snapshot (674 at Atlantic x Flatbush). The
    // write limit allows each record one write plus the corner's and its tally's two (counts and,
    // on this judge-door corner, points), so a second write of any record fails.
    const LARGEST = 674;
    const t = convexTest({
      schema,
      modules,
      transactionLimits: { documentsWritten: LARGEST + 3 },
    });
    const rows = (dx: number): Row[] =>
      Array.from({ length: LARGEST }, (_, i) => ({
        ...CHI_ROWS[1],
        sourceKey: `synthetic-size-${i}`,
        x: i + dx,
      }));
    await seedInBatches(t, slug, rows(0), SHA[slug]);
    // Every value changes, so finishRecords rewrites every record and replaces the corner.
    const finish = await seedInBatches(t, slug, rows(0.5), NEXT);
    expect(finish).toEqual({ removed: 0, revealed: 0, active: LARGEST, corner: "updated" });
    const pile = await t.query(api.corners.pile, { slug });
    expect(pile?.records.map((r) => r.x).sort((a, b) => a - b)).toEqual(rows(0.5).map((r) => r.x));
  });

  it("keeps a new corner and its rows off the page until finishRecords", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug));
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: SHA[slug],
      fileSha256: SHA[slug],
      records: CHI_ROWS,
    });
    expect(await t.query(api.corners.pile, { slug })).toBeNull();

    await t.mutation(internal.seed.finishRecords, {
      slug,
      snapshotSha256: SHA[slug],
      sourceKeys: CHI_ROWS.map((r) => r.sourceKey),
    });
    expect((await t.query(api.corners.pile, { slug }))?.records).toHaveLength(3);
  });

  it("treats a corner as unknown from its first upsertCorner until its first finishRecords", async () => {
    const t = newTest();
    const hidden = async () => {
      expect(await t.query(api.corners.list, {})).toEqual([]);
      expect(await t.query(api.corners.pile, { slug })).toBeNull();
      expect(await t.query(api.corners.live, { slug })).toBeNull();
    };
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug));
    await hidden();
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: SHA[slug],
      fileSha256: SHA[slug],
      records: CHI_ROWS.slice(0, 2),
    });
    // The first seed stops here, as an interrupted run would: still no corner on the page.
    await hidden();

    // The next run finishes it, and only then does the corner show, with every record.
    const rerun = await seed(t, slug);
    expect(rerun.corner.change).toBe("unchanged");
    expect(rerun.finish).toEqual({ removed: 0, revealed: 3, active: 3, corner: "updated" });
    expect((await t.query(api.corners.list, {})).map((c) => c.slug)).toEqual([slug]);
    expect((await t.query(api.corners.pile, { slug }))?.records).toHaveLength(3);
    expect((await t.query(api.corners.live, { slug }))?.recordsTotal).toBe(3);
    expect(await cornerRow(t, slug)).not.toHaveProperty("staging");
  });

  it("finishes an interrupted first seed onto a different snapshot, then shows it", async () => {
    const t = newTest();
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug));
    await stage(t, SHA[slug], CHI_ROWS.slice(0, 1));
    // The next run brings another snapshot before the first one ever finished.
    const rerun = await seed(t, slug, CHI_ROWS, NEXT);
    expect(rerun.finish.corner).toBe("updated");
    expect((await t.query(api.corners.pile, { slug }))?.corner.snapshotSha256).toBe(NEXT);
    expect((await t.query(api.corners.live, { slug }))?.recordsTotal).toBe(3);
  });

  it("keeps showing a corner stored without the staging field, through a new snapshot", async () => {
    const t = newTest();
    await seed(t, slug);
    // Corners seeded before the field existed lack it, exactly like this one after its finish.
    // Only `staging: true` hides a corner; an absent field never does.
    const stored = await cornerRow(t, slug);
    expect(stored).not.toHaveProperty("staging");
    const shown = async () => {
      expect((await t.query(api.corners.list, {})).map((c) => c.slug)).toEqual([slug]);
      expect((await t.query(api.corners.pile, { slug }))?.records).toHaveLength(3);
      expect((await t.query(api.corners.live, { slug }))?.recordsTotal).toBe(3);
    };
    await shown();
    // Staging a new snapshot on it, and stopping there, leaves it shown as it was.
    expect((await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT))).change).toBe(
      "staged",
    );
    await shown();
    expect(await cornerRow(t, slug)).not.toHaveProperty("staging");
  });

  it("refuses a batch of the old snapshot while a new one is staged", async () => {
    const t = newTest();
    await seed(t, slug, CHI_ROWS.slice(0, 2));
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT));
    await expect(
      t.mutation(internal.seed.upsertRecords, {
        slug,
        snapshotSha256: SHA[slug],
        fileSha256: SHA[slug],
        records: [CHI_ROWS[2]],
      }),
    ).rejects.toThrow("was seeded from snapshot");
    expect(await shownKeys(t)).toEqual(
      CHI_ROWS.slice(0, 2)
        .map((r) => r.sourceKey)
        .sort(),
    );
  });

  /** Stages one batch of `sha` on the Chicago corner. */
  const stage = (t: T, sha: string, records: Row[]) =>
    t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: sha,
      fileSha256: sha,
      records,
    });
  const finish = (t: T, sha: string, rows: Row[]) =>
    t.mutation(internal.seed.finishRecords, {
      slug,
      snapshotSha256: sha,
      sourceKeys: rows.map((r) => r.sourceKey),
    });

  it("never finishes a snapshot with a record another snapshot staged", async () => {
    const t = newTest();
    const B = "b".repeat(64);
    const C = "c".repeat(64);
    await seed(t, slug, CHI_ROWS.slice(0, 2));
    // SYNTHETIC record K, new in both B and C, with a different value in each.
    const kB: Row = { ...CHI_ROWS[2], sourceKey: "synthetic-k", x: 10 };
    const kC: Row = { ...kB, x: 20 };
    const rowsC = [...CHI_ROWS.slice(0, 2), kC];

    await t.mutation(
      internal.seed.upsertCorner,
      cornerArgs(slug, B, [...CHI_ROWS.slice(0, 2), kB]),
    );
    await stage(t, B, [kB]);
    // B is abandoned. Staging C clears B's slot; every row of C but K arrives.
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, C, rowsC));
    expect((await allRecords(t)).filter((r) => r.staged !== undefined)).toEqual([]);
    await stage(t, C, CHI_ROWS.slice(0, 2));
    const cornerBefore = await cornerRow(t, slug);
    const pileBefore = await t.query(api.corners.pile, { slug });

    await expect(finish(t, C, rowsC)).rejects.toThrow("1 snapshot record(s) were never seeded");
    expect(await cornerRow(t, slug)).toEqual(cornerBefore);
    expect(cornerBefore?.snapshotSha256).toBe(SHA[slug]);
    expect(await t.query(api.corners.pile, { slug })).toEqual(pileBefore);
    expect(withoutIds(pileBefore?.records)).toEqual(CHI_ROWS.slice(0, 2).map(viewOf));

    // Once C's own K arrives, C finishes with C's value.
    await stage(t, C, [kC]);
    expect(await finish(t, C, rowsC)).toEqual({
      removed: 0,
      revealed: 1,
      active: 3,
      corner: "updated",
    });
    const pileAfter = await t.query(api.corners.pile, { slug });
    expect(withoutIds(pileAfter?.records)).toEqual(rowsC.map(viewOf));
  });

  it("drops staged records when the staged snapshot changes under the same sha", async () => {
    const t = newTest();
    const B = "b".repeat(64);
    await seed(t, slug, CHI_ROWS.slice(0, 2));
    // SYNTHETIC record K on halsted-n, a leg the corner file then drops while the records file,
    // and so the sha, stays the same.
    const k: Row = {
      ...CHI_ROWS[2],
      sourceKey: "synthetic-k",
      vehicles: [{ leg: "halsted-n", maneuver: "LEFT" }],
    };
    const rowsB = [...CHI_ROWS.slice(0, 2), k];
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, B, rowsB));
    await stage(t, B, rowsB);

    const withB = cornerArgs(slug, B, rowsB);
    const fewerLegs = { ...withB, legs: withB.legs.filter((l) => l.legId !== "halsted-n") };
    expect((await t.mutation(internal.seed.upsertCorner, fewerLegs)).change).toBe("staged");
    await expect(finish(t, B, rowsB)).rejects.toThrow("3 snapshot record(s) were never seeded");
    await expect(stage(t, B, [k])).rejects.toThrow('unknown leg "halsted-n"');
    expect((await cornerRow(t, slug))?.snapshotSha256).toBe(SHA[slug]);
  });
});

describe("movementKeyOf", () => {
  // Every row in this block is SYNTHETIC.
  it("takes the first placed vehicle that went straight, left, right or made a U-turn", () => {
    expect(
      movementKeyOf([
        { leg: null, maneuver: "LEFT" },
        { leg: "syn-a", maneuver: "STOPPED" },
        { leg: "syn-b", maneuver: "U_TURN" },
        { leg: "syn-c", maneuver: "STRAIGHT" },
      ]),
    ).toBe("syn-b:U_TURN");
    expect(movementKeyOf([{ leg: "syn-a", maneuver: "RIGHT" }])).toBe("syn-a:RIGHT");
  });

  it("is unset when no placed vehicle turned or went straight", () => {
    expect(movementKeyOf([])).toBeUndefined();
    expect(
      movementKeyOf([
        { leg: null, maneuver: "STRAIGHT" },
        { leg: "syn-a", maneuver: "PARKED" },
        { leg: "syn-a", maneuver: "LANE_CHANGE" },
        { leg: "syn-a", maneuver: "BACKING" },
        { leg: "syn-a", maneuver: "OTHER" },
      ]),
    ).toBeUndefined();
  });
});

async function seedAll(t: T) {
  for (const slug of Object.keys(SHA) as Slug[]) await seed(t, slug);
}

async function cornerId(t: T, slug: Slug): Promise<Id<"corners">> {
  const corner = await t.run(
    async (ctx) =>
      await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique(),
  );
  if (corner === null) throw new Error(`test setup: ${slug} was not seeded`);
  return corner._id;
}

async function addRoom(t: T, corner: Id<"corners">, kind: "judge" | "public", keyHash: string) {
  return await t.run(
    async (ctx) =>
      await ctx.db.insert("rooms", {
        cornerId: corner,
        kind,
        keyHash,
        expiresAt: Date.UTC(2030, 0, 1),
        live: { words: "a car turned left", progress: 0.4, engine: "voice", updatedAt: 7 },
      }),
  );
}

/** A SYNTHETIC account. */
async function addAccount(
  t: T,
  corner: Id<"corners">,
  roomId: Id<"rooms">,
  pile: "public" | "judge",
  status: Doc<"accounts">["status"],
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("accounts", {
      cornerId: corner,
      roomId,
      pile,
      seat: "walker",
      fromLeg: "halsted-n",
      movement: "LEFT",
      movementKey: "halsted-n:LEFT",
      monthBucket: "2026-12",
      engine: "typed",
      status,
      parseVersion: 1,
      kernelHash: "0".repeat(64),
    });
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("corners.pile", () => {
  it("returns the right record count and sourceKind for each seeded corner", async () => {
    // With the Georgia switch on, so the SYNTHETIC Georgia rows come back too.
    vi.stubEnv("SW_GDOT_PUBLIC", "1");
    const t = newTest();
    await seedAll(t);
    const want: [Slug, number, "arrows" | "dots"][] = [
      ["nyc-atlantic-flatbush", 3, "arrows"],
      ["chi-halsted-roosevelt", 3, "arrows"],
      ["ga-chastain-frey", 2, "dots"],
      ["ga-frey-skipspann", 0, "dots"],
    ];
    for (const [slug, count, kind] of want) {
      const pile = await t.query(api.corners.pile, { slug });
      expect(pile?.records).toHaveLength(count);
      expect(pile?.corner.sourceKind).toBe(kind);
      expect(pile?.corner.slug).toBe(slug);
    }
  });

  it("returns records oldest first, with only the point, the day and the movement", async () => {
    const t = newTest();
    await seed(t, "chi-halsted-roosevelt", [...CHI_ROWS].reverse());
    const pile = await t.query(api.corners.pile, { slug: "chi-halsted-roosevelt" });
    expect(pile?.corner.title).toBe("Halsted St x Roosevelt Rd");
    // Local Chicago dates: the second row is 23:00 Central on the 23rd, 04:00 UTC on the 24th.
    expect(pile?.records.map((r) => r.date)).toEqual(["2015-08-29", "2015-09-23", "2015-09-25"]);
    // The vehicles, collision type and pedestrian flag stay on the server: the map draws the
    // arrow from the movement alone (src/machine/glyphs.ts). The null is for the installed
    // Android apps (nativeContract.test.ts).
    expect(pile?.records[0]).toEqual({
      _id: expect.any(String),
      date: "2015-08-29",
      x: 6.86,
      y: 10.9,
      collisionType: null,
      movementKey: "roosevelt-w:STRAIGHT",
    });
    expect(JSON.stringify(pile)).not.toMatch(/REAR END|TURNING|vehicles|pedBike|maneuver/);
  });

  it("leaves out removed records", async () => {
    const t = newTest();
    await seed(t, "chi-halsted-roosevelt");
    // A later snapshot (SYNTHETIC sha256) drops the third row.
    await seed(t, "chi-halsted-roosevelt", CHI_ROWS.slice(0, 2), "e".repeat(64));
    const pile = await t.query(api.corners.pile, { slug: "chi-halsted-roosevelt" });
    expect(pile?.records).toHaveLength(2);
    expect(pile?.records.map((r) => r.date)).not.toContain("2015-09-25");
  });

  it("returns null for a slug that is not a seeded corner", async () => {
    const t = newTest();
    await seedAll(t);
    expect(await t.query(api.corners.pile, { slug: "nowhere-at-all" })).toBeNull();
  });
});

// SW_GDOT_PUBLIC is the production kill switch for Georgia rows. It fails closed: unless the
// value is exactly "1", Georgia rows stay on the server and only their count (corners.live)
// shows. Every Georgia row here is SYNTHETIC.
describe("corners.pile with the SW_GDOT_PUBLIC switch", () => {
  const GA = "ga-chastain-frey";

  it("hides every Georgia row when the switch is unset, and live still counts them", async () => {
    vi.stubEnv("SW_GDOT_PUBLIC", undefined);
    const t = newTest();
    await seedAll(t);
    const pile = await t.query(api.corners.pile, { slug: GA });
    expect(pile?.records).toEqual([]);
    expect(pile?.rowsHidden).toBe(true);
    expect(pile?.corner.slug).toBe(GA);
    expect((await t.query(api.corners.live, { slug: GA }))?.recordsTotal).toBe(2);
  });

  it.each(["", "0", "true", " 1", "1 ", "01", "yes"])(
    "still hides Georgia rows when the switch is %j",
    async (value) => {
      vi.stubEnv("SW_GDOT_PUBLIC", value);
      const t = newTest();
      await seedAll(t);
      const pile = await t.query(api.corners.pile, { slug: GA });
      expect(pile?.records).toEqual([]);
      expect(pile?.rowsHidden).toBe(true);
      expect((await t.query(api.corners.live, { slug: GA }))?.recordsTotal).toBe(2);
    },
  );

  it('returns each Georgia row with exactly five keys when the switch is "1"', async () => {
    vi.stubEnv("SW_GDOT_PUBLIC", "1");
    const t = newTest();
    await seedAll(t);
    const pile = await t.query(api.corners.pile, { slug: GA });
    expect(pile?.rowsHidden).toBe(false);
    expect(pile?.records).toHaveLength(GA_SYNTHETIC_ROWS.length);
    for (const record of pile?.records ?? []) {
      expect(Object.keys(record).sort()).toEqual(["_id", "collisionType", "date", "x", "y"]);
      // The local date only, as plain text: no time of day leaves the server.
      expect(record.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // The point and the local day; GDOT's collision type stays on the server.
    expect(pile?.records[0]).toEqual({
      _id: expect.any(String),
      date: "2025-01-15",
      x: GA_SYNTHETIC_ROWS[0].x,
      y: GA_SYNTHETIC_ROWS[0].y,
      collisionType: null,
    });
    expect(JSON.stringify(pile)).not.toContain("synthetic-ga-");
    expect(JSON.stringify(pile)).not.toContain(GA_SYNTHETIC_ROWS[0].collisionType);
  });

  it("reports no hidden rows for a Georgia corner that has none", async () => {
    vi.stubEnv("SW_GDOT_PUBLIC", undefined);
    const t = newTest();
    await seedAll(t);
    const pile = await t.query(api.corners.pile, { slug: "ga-frey-skipspann" });
    expect(pile?.records).toEqual([]);
    expect(pile?.rowsHidden).toBe(false);
  });

  it("leaves NYC and Chicago rows exactly as they are, switch on or off", async () => {
    const t = newTest();
    await seedAll(t);
    const read = async () => ({
      nyc: await t.query(api.corners.pile, { slug: "nyc-atlantic-flatbush" }),
      chi: await t.query(api.corners.pile, { slug: "chi-halsted-roosevelt" }),
    });
    vi.stubEnv("SW_GDOT_PUBLIC", undefined);
    const off = await read();
    vi.stubEnv("SW_GDOT_PUBLIC", "1");
    const on = await read();

    expect(on).toEqual(off);
    expect(off.nyc?.rowsHidden).toBe(false);
    expect(off.nyc?.records).toHaveLength(NYC_ROWS.length);
    expect(off.chi?.records).toHaveLength(CHI_ROWS.length);
    expect(Object.keys(off.nyc?.records[1] ?? {}).sort()).toEqual([
      "_id",
      "collisionType",
      "date",
      "movementKey",
      "x",
      "y",
    ]);
  });
});

describe("corners.live", () => {
  it("starts with no neighbours and counts records by movement on a fresh seed", async () => {
    const t = newTest();
    await seedAll(t);
    // Three crashes, four movements: one crash had a car turning left and one going straight.
    expect(await t.query(api.corners.live, { slug: "chi-halsted-roosevelt" })).toEqual({
      recordsTotal: 3,
      neighboursPublic: 0,
      byMovement: {
        "roosevelt-w:STRAIGHT": 2,
        "halsted-s:STRAIGHT": 1,
        "roosevelt-w:LEFT": 1,
      },
    });
    // The 2012 NYC row has no placed vehicle, so it counts in the total but under no movement.
    expect(await t.query(api.corners.live, { slug: "nyc-atlantic-flatbush" })).toEqual({
      recordsTotal: 3,
      neighboursPublic: 0,
      byMovement: { "atlantic-nw:LEFT": 1, "atlantic-se:STRAIGHT": 1 },
    });
    expect(await t.query(api.corners.live, { slug: "ga-chastain-frey" })).toEqual({
      recordsTotal: 2,
      neighboursPublic: 0,
      byMovement: {},
    });
  });

  it("counts only published public-pile accounts; judge-room accounts never add", async () => {
    const t = newTest();
    await seedAll(t);
    const chi = await cornerId(t, "chi-halsted-roosevelt");
    const nyc = await cornerId(t, "nyc-atlantic-flatbush");
    const publicRoom = await addRoom(t, chi, "public", "a".repeat(64));
    const judgeRoom = await addRoom(t, chi, "judge", "b".repeat(64));
    const nycRoom = await addRoom(t, nyc, "public", "c".repeat(64));

    await addAccount(t, chi, publicRoom, "public", "published");
    for (const status of ["pending", "scrubbed", "removed"] as const) {
      await addAccount(t, chi, publicRoom, "public", status);
    }
    await addAccount(t, chi, judgeRoom, "judge", "published");
    await addAccount(t, chi, judgeRoom, "judge", "published");
    await addAccount(t, nyc, nycRoom, "public", "published");

    const live = await t.query(api.corners.live, { slug: "chi-halsted-roosevelt" });
    expect(live?.neighboursPublic).toBe(1);
    expect(live?.recordsTotal).toBe(3);
  });

  it("never counts a Georgia row under a movement, but counts it in the total", async () => {
    const t = newTest();
    await seed(t, "ga-chastain-frey");
    // SYNTHETIC corruption the seed refuses: a third Georgia record that carries a movementKey.
    // Written past the seed, so the corner's stored tally is dropped too, as on a corner seeded
    // before tallies existed: corners.live counts from the records.
    await t.run(async (ctx) => {
      for (const tally of await ctx.db.query("cornerTallies").collect())
        await ctx.db.delete("cornerTallies", tally._id);
      const [first] = await ctx.db.query("records").collect();
      const { _id, _creationTime, ...fields } = first;
      void _id;
      void _creationTime;
      expect(fields.source).toBe("gdot");
      await ctx.db.insert("records", {
        ...fields,
        sourceKey: "synthetic-ga-moving",
        movementKey: "synthetic-leg:LEFT",
      });
    });
    const counted = { recordsTotal: 3, neighboursPublic: 0, byMovement: {} };
    expect(await t.query(api.corners.live, { slug: "ga-chastain-frey" })).toEqual(counted);
    // Three records against the snapshot's bound count of two: the backfill reports the tally
    // as unusable, and corners.live keeps counting the records.
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 0,
      current: 0,
      unusable: 1,
    });
    expect(await t.query(api.corners.live, { slug: "ga-chastain-frey" })).toEqual(counted);
  });

  it("leaves removed records out of the total and the movement counts", async () => {
    const t = newTest();
    await seed(t, "chi-halsted-roosevelt");
    // A later snapshot (SYNTHETIC sha256) drops the third row.
    await seed(t, "chi-halsted-roosevelt", CHI_ROWS.slice(0, 2), "e".repeat(64));
    expect(await t.query(api.corners.live, { slug: "chi-halsted-roosevelt" })).toEqual({
      recordsTotal: 2,
      neighboursPublic: 0,
      byMovement: { "roosevelt-w:STRAIGHT": 1, "halsted-s:STRAIGHT": 1 },
    });
  });

  it("returns a room of this corner without its key hash, and null for any other room", async () => {
    const t = newTest();
    await seedAll(t);
    const chi = await cornerId(t, "chi-halsted-roosevelt");
    const nyc = await cornerId(t, "nyc-atlantic-flatbush");
    const judgeRoom = await addRoom(t, chi, "judge", "d".repeat(64));
    const nycRoom = await addRoom(t, nyc, "public", "e".repeat(64));

    const live = await t.query(api.corners.live, {
      slug: "chi-halsted-roosevelt",
      roomId: judgeRoom,
    });
    // No exact time in the room view: expired, not expiresAt, and no updatedAt. No words
    // either; a judge room's words come from corners.judgeWords.
    expect(live?.room).toEqual({
      _id: judgeRoom,
      kind: "judge",
      expired: false,
      live: { progress: 0.4, engine: "voice" },
    });
    expect(
      await t.query(api.corners.judgeWords, { slug: "chi-halsted-roosevelt", roomId: judgeRoom }),
    ).toEqual({ words: "a car turned left" });
    expect(JSON.stringify(live)).not.toContain("d".repeat(64));

    const elsewhere = await t.query(api.corners.live, {
      slug: "chi-halsted-roosevelt",
      roomId: nycRoom,
    });
    expect(elsewhere?.room).toBeNull();
  });

  it("returns null for a slug that is not a seeded corner", async () => {
    const t = newTest();
    expect(await t.query(api.corners.live, { slug: "nowhere-at-all" })).toBeNull();
  });
});

describe("corners.list", () => {
  it("lists the four corners by slug, with the judge door on Halsted x Roosevelt only", async () => {
    const t = newTest();
    await seedAll(t);
    const list = await t.query(api.corners.list, {});
    expect(list.map((c) => [c.slug, c.sourceKind, c.judgeDoor])).toEqual([
      ["chi-halsted-roosevelt", "arrows", true],
      ["ga-chastain-frey", "dots", false],
      ["ga-frey-skipspann", "dots", false],
      ["nyc-atlantic-flatbush", "arrows", false],
    ]);
    expect(list[0]).toEqual({
      slug: "chi-halsted-roosevelt",
      title: "Halsted St x Roosevelt Rd",
      city: "Chicago, IL",
      sourceKind: "arrows",
      judgeDoor: true,
      windowStart: "2015-08-29",
      windowEnd: "2026-11-18",
    });
  });

  it("is empty before the seed runs", async () => {
    const t = newTest();
    expect(await t.query(api.corners.list, {})).toEqual([]);
  });
});

describe("stored tallies (convex/tallies.ts)", () => {
  /** Each shown corner's stored tally, beside the same tally counted from its records. */
  async function storedAndCounted(t: T) {
    return t.run(async (ctx) => {
      const pairs = [];
      for (const corner of await ctx.db.query("corners").collect()) {
        if (corner.staging) continue;
        const counts = await ctx.db
          .query("cornerTallies")
          .withIndex("by_corner", (q) => q.eq("cornerId", corner._id))
          .unique();
        const points = await ctx.db
          .query("cornerPoints")
          .withIndex("by_corner", (q) => q.eq("cornerId", corner._id))
          .unique();
        expect(counts?.cornerId).toBe(corner._id);
        const stored: Record<string, unknown> = {
          version: counts?.version,
          snapshotSha256: counts?.snapshotSha256,
          recordsTotal: counts?.recordsTotal,
          byMovement: counts?.byMovement,
        };
        if (points !== null) {
          // The points carry the same stamp as the counts.
          expect([points.version, points.snapshotSha256]).toEqual([
            counts?.version,
            counts?.snapshotSha256,
          ]);
          stored.points = points.points;
        }
        pairs.push({
          slug: corner.slug,
          stored: stored as ReturnType<typeof tallyOf>,
          counted: tallyOf(corner, await scanShown(ctx, corner)),
        });
      }
      return pairs;
    });
  }

  async function expectTalliesMatchRecords(t: T, corners: number) {
    const pairs = await storedAndCounted(t);
    expect(pairs).toHaveLength(corners);
    for (const { slug, stored, counted } of pairs) expect(stored, slug).toEqual(counted);
  }

  /** What the pages read: corners.live for every corner, and proof.summary. */
  async function pagesRead(t: T) {
    const live = [];
    for (const slug of Object.keys(SHA) as Slug[])
      live.push(await t.query(api.corners.live, { slug }));
    return { live, summary: await t.query(api.proof.summary, {}) };
  }

  it("writes each corner's tally in finishRecords, equal to a count of its records", async () => {
    const t = newTest();
    await seedAll(t);
    await expectTalliesMatchRecords(t, 4);
    const pairs = await storedAndCounted(t);
    // Points only on the judge door, one per shown record.
    for (const { slug, stored } of pairs)
      expect(stored.points?.length, slug).toBe(
        slug === "chi-halsted-roosevelt" ? ROWS[slug].length : undefined,
      );
  });

  it("keeps the tally equal to the records through a staged snapshot, a moved, a removed and a new row", async () => {
    const t = newTest();
    const slug = "chi-halsted-roosevelt";
    await seed(t, slug);
    // SYNTHETIC next snapshot: the first row gone, the second moved, one new row.
    const NEXT = "b".repeat(64);
    const next: Row[] = [
      { ...ROWS[slug][1], x: ROWS[slug][1].x + 0.5 },
      ...ROWS[slug].slice(2),
      { ...ROWS[slug][1], sourceKey: "synthetic-tally-new", y: ROWS[slug][1].y + 1 },
    ];
    await t.mutation(internal.seed.upsertCorner, cornerArgs(slug, NEXT, next));
    await t.mutation(internal.seed.upsertRecords, {
      slug,
      snapshotSha256: NEXT,
      fileSha256: NEXT,
      records: next,
    });
    // Staged, not shown: the corner and its tally still hold the old snapshot.
    await expectTalliesMatchRecords(t, 1);
    expect((await storedAndCounted(t))[0].stored.snapshotSha256).toBe(SHA[slug]);
    await t.mutation(internal.seed.finishRecords, {
      slug,
      snapshotSha256: NEXT,
      sourceKeys: next.map((r) => r.sourceKey),
    });
    await expectTalliesMatchRecords(t, 1);
    const [{ stored }] = await storedAndCounted(t);
    expect(stored.snapshotSha256).toBe(NEXT);
    expect(stored.recordsTotal).toBe(next.length);
    expect(stored.points?.map((p) => p.x).sort()).toEqual(next.map((r) => r.x).sort());
  });

  it("gives the pages the same answer from the tallies as from the records, and backfills them once", async () => {
    const t = newTest();
    await seedAll(t);
    const fromTallies = await pagesRead(t);
    expect(fromTallies.summary.kernelParity?.matches).toBe(true);
    const dropStored = (tables: ("cornerTallies" | "cornerPoints")[]) =>
      t.run(async (ctx) => {
        for (const table of tables)
          for (const doc of await ctx.db.query(table).collect())
            await ctx.db.delete(table, doc._id);
      });
    await dropStored(["cornerTallies", "cornerPoints"]);
    expect(await pagesRead(t)).toEqual(fromTallies);
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 4,
      current: 0,
      unusable: 0,
    });
    await expectTalliesMatchRecords(t, 4);
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 0,
      current: 4,
      unusable: 0,
    });
    expect(await pagesRead(t)).toEqual(fromTallies);
    // Only the judge door's points missing: the backfill writes that one corner.
    await dropStored(["cornerPoints"]);
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 1,
      current: 3,
      unusable: 0,
    });
    await expectTalliesMatchRecords(t, 4);
    expect(await pagesRead(t)).toEqual(fromTallies);
  });

  it("reads only current stored counts and points, never ones from another snapshot or version", async () => {
    const t = newTest();
    await seedAll(t);
    const slug = "chi-halsted-roosevelt";
    const real = (await t.query(api.corners.live, { slug }))?.recordsTotal;
    expect(real).toBe(ROWS[slug].length);
    const { counts, points } = await t.run(async (ctx) => {
      const corner = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      const id = corner!._id;
      return {
        counts: (await ctx.db
          .query("cornerTallies")
          .withIndex("by_corner", (q) => q.eq("cornerId", id))
          .unique())!,
        points: (await ctx.db
          .query("cornerPoints")
          .withIndex("by_corner", (q) => q.eq("cornerId", id))
          .unique())!,
      };
    });
    // SYNTHETIC marker: a movement no record has. Counts that carry it can only come from the
    // stored tally, so it shows which source a reader used.
    const MARKER = "synthetic-stored-marker";
    const marked = { ...counts.byMovement, [MARKER]: 0 };
    const restore = () =>
      t.run(async (ctx) => {
        const { _id, _creationTime, ...c } = counts;
        const { _id: pid, _creationTime: pct, ...p } = points;
        void _creationTime;
        void pct;
        await ctx.db.replace("cornerTallies", _id, c);
        await ctx.db.replace("cornerPoints", pid, p);
      });
    const patchCounts = (fields: Partial<Doc<"cornerTallies">>) =>
      t.run((ctx) => ctx.db.patch("cornerTallies", counts._id, { byMovement: marked, ...fields }));
    const patchPoints = (fields: Partial<Doc<"cornerPoints">>) =>
      t.run((ctx) => ctx.db.patch("cornerPoints", points._id, fields));
    const liveReadStored = async () =>
      MARKER in ((await t.query(api.corners.live, { slug }))?.byMovement ?? {});
    const parity = async () => {
      const summary = await t.query(api.proof.summary, {});
      const run = await t.query(api.proof.kernelParity, {});
      return {
        recordsTotal: summary.corners.find((c) => c.slug === slug)?.recordsTotal,
        matches: summary.kernelParity?.matches,
        records: run?.records,
        keys: run?.keys,
        counts: run?.counts,
      };
    };
    const fromRecords = await parity();
    expect(fromRecords).toMatchObject({ recordsTotal: real, matches: true, records: real });

    // Positive controls. The marked counts still add up, so corners.live reads them. Then one
    // record moves to the marker movement in both the counts and the points, which still agree,
    // so the kernel runs on the stored points: the marker is among the movements it checks.
    await patchCounts({});
    expect(await liveReadStored()).toBe(true);
    const [first, ...rest] = points.points;
    expect(first.movementKey).toBeDefined();
    expect(fromRecords.keys).not.toContain(MARKER);
    await patchCounts({
      byMovement: {
        ...counts.byMovement,
        [first.movementKey!]: counts.byMovement[first.movementKey!] - 1,
        [MARKER]: 1,
      },
    });
    await patchPoints({ points: [{ ...first, movementKey: MARKER }, ...rest] });
    expect(await liveReadStored()).toBe(true);
    const relabelled = await parity();
    expect(relabelled.records).toBe(real);
    expect(relabelled.keys).toContain(MARKER);
    await restore();
    expect(await parity()).toEqual(fromRecords);

    // Counts that are stale or do not add up: every reader counts the records.
    for (const bad of [
      { snapshotSha256: "c".repeat(64) },
      { version: TALLY_VERSION - 1 },
      { recordsTotal: real! + 1 },
      { recordsTotal: real! - 1 },
      { byMovement: { ...marked, [MARKER]: real! + 1 } },
      { byMovement: { ...marked, [MARKER]: 0.5 } },
      { byMovement: { ...marked, [MARKER]: -1 } },
    ]) {
      await patchCounts(bad);
      expect(await liveReadStored(), JSON.stringify(bad)).toBe(false);
      expect(await parity(), JSON.stringify(bad)).toEqual(fromRecords);
      await restore();
    }

    // Current counts, with points that are stale, cut short, padded or moved to another
    // movement: corners.live never reads the points, so it still reads the stored counts;
    // proof.summary and proof.kernelParity count the records.
    const otherKey = rest.find((p) => p.movementKey !== first.movementKey)?.movementKey;
    expect(otherKey).toBeDefined();
    for (const bad of [
      { snapshotSha256: "c".repeat(64) },
      { version: TALLY_VERSION - 1 },
      { points: points.points.slice(0, 1) },
      { points: points.points.slice(1) },
      { points: [...points.points, first] },
      { points: [{ ...first, movementKey: otherKey }, ...rest] },
      // As a version 1 tally stored them: only the movement each record is drawn under.
      { points: points.points.map(({ x, y, movementKey }) => ({ x, y, movementKey })) },
    ]) {
      await patchCounts({});
      await patchPoints(bad);
      expect(await liveReadStored()).toBe(true);
      expect(await parity(), JSON.stringify(bad).slice(0, 80)).toEqual(fromRecords);
      await restore();
    }
    await t.run((ctx) => ctx.db.delete("cornerPoints", points._id));
    expect(await parity()).toEqual(fromRecords);
    // The backfill rewrites a tally that does not add up.
    await patchCounts({ recordsTotal: real! + 1 });
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 1,
      current: 3,
      unusable: 0,
    });
    await expectTalliesMatchRecords(t, 4);
  });

  it("counts a Georgia corner's records when its stored counts put any under a movement, and reports an unbound corner", async () => {
    const t = newTest();
    await seedAll(t);
    const tallyOfCorner = (slug: Slug) =>
      t.run(async (ctx) => {
        const corner = (await ctx.db
          .query("corners")
          .withIndex("by_slug", (q) => q.eq("slug", slug))
          .unique())!;
        const counts = (await ctx.db
          .query("cornerTallies")
          .withIndex("by_corner", (q) => q.eq("cornerId", corner._id))
          .unique())!;
        return { corner, counts };
      });
    // Positive control: a movement-free marker added to a Georgia corner's counts is read.
    const ga = "ga-chastain-frey";
    const { corner, counts } = await tallyOfCorner(ga);
    expect(counts.byMovement).toEqual({});
    const patch = (byMovement: Record<string, number>) =>
      t.run((ctx) => ctx.db.patch("cornerTallies", counts._id, { byMovement }));
    await patch({ "synthetic-marker": 0 });
    expect((await t.query(api.corners.live, { slug: ga }))?.byMovement).toEqual({
      "synthetic-marker": 0,
    });
    // SYNTHETIC: one Georgia record counted under a movement. Georgia rows never have one.
    await patch({ "synthetic-leg:LEFT": 1 });
    expect((await t.query(api.corners.live, { slug: ga }))?.byMovement).toEqual({});
    expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
      written: 1,
      current: 3,
      unusable: 0,
    });
    await expectTalliesMatchRecords(t, 4);

    // A corner seeded before snapshots were bound to a record count: its stored counts are
    // never read, and the backfill says so on every run.
    await t.run((ctx) => ctx.db.patch("corners", corner._id, { rowCount: undefined }));
    await patch({ "synthetic-marker": 0 });
    expect((await t.query(api.corners.live, { slug: ga }))?.byMovement).toEqual({});
    for (let run = 0; run < 2; run++)
      expect(await t.action(internal.seed.backfillTallies, {})).toEqual({
        written: 0,
        current: 3,
        unusable: 1,
      });
  });

  it("is right only while tallies.ts is the one module that writes the tally tables", async () => {
    const write =
      /\bdb\.(?:insert|patch|replace|delete)\(\s*["'](?:cornerTallies|cornerPoints)["']/;
    expect(write.test('await ctx.db.replace("cornerPoints", id, next);')).toBe(true);
    const dir = new URL(".", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThanOrEqual(20);
    const writers = files.filter((f) => write.test(readFileSync(new URL(f, dir), "utf8")));
    expect(writers).toEqual(["tallies.ts"]);
  });

  it("is right only while seed.ts is the one module that writes crash records", async () => {
    const write = /\bdb\.(?:insert|patch|replace|delete)\(\s*["']records["']/;
    // Positive control: the pattern finds a write.
    expect(write.test('await ctx.db.patch("records", id, { removed: true });')).toBe(true);
    const dir = new URL(".", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThanOrEqual(20);
    const writers = files.filter((f) => write.test(readFileSync(new URL(f, dir), "utf8")));
    expect(writers).toEqual(["seed.ts"]);
  });
});

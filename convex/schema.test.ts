// Checks that the schema enforces the shapes and declares the indexes the corner
// functions rely on. Every value below is synthetic.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

const SHA = "0".repeat(64);

function corner(slug: string) {
  return {
    slug,
    title: "Synthetic St x Example Ave",
    city: "Testville, ZZ",
    sourceKind: "arrows" as const,
    radiusM: 40,
    legs: [{ legId: "synthetic-n", name: "Synthetic Street", bearingDeg: 0 }],
    snapshotSha256: SHA,
    windowStart: "2020-01-01",
    windowEnd: "2020-12-31",
    attribution: ["Synthetic credit line."],
    judgeDoor: false,
  };
}

function record(cornerId: Id<"corners">, sourceKey: string) {
  return {
    cornerId,
    source: "nyc" as const,
    sourceKey,
    occurredAt: Date.UTC(2020, 5, 1),
    x: 1,
    y: -2,
    collisionType: null,
    vehicles: [{ leg: "synthetic-n", maneuver: "LEFT" as const }],
    movementKey: "synthetic-n:LEFT",
    pedBike: false,
    removed: false,
  };
}

describe("schema", () => {
  it("finds a corner by slug and its records by every records index", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const cornerId = await ctx.db.insert("corners", corner("synthetic-corner"));
      await ctx.db.insert("records", record(cornerId, "syn-1"));

      const bySlug = await ctx.db
        .query("corners")
        .withIndex("by_slug", (q) => q.eq("slug", "synthetic-corner"))
        .unique();
      expect(bySlug?._id).toBe(cornerId);

      const byDate = await ctx.db
        .query("records")
        .withIndex("by_corner_date", (q) => q.eq("cornerId", cornerId))
        .collect();
      const byMovement = await ctx.db
        .query("records")
        .withIndex("by_corner_movement", (q) =>
          q.eq("cornerId", cornerId).eq("movementKey", "synthetic-n:LEFT"),
        )
        .collect();
      const bySourceKey = await ctx.db
        .query("records")
        .withIndex("by_source_key", (q) => q.eq("source", "nyc").eq("sourceKey", "syn-1"))
        .collect();
      expect([byDate.length, byMovement.length, bySourceKey.length]).toEqual([1, 1, 1]);
    });
  });

  it("refuses a corner whose sourceKind is neither arrows nor dots", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.run(async (ctx) => {
        await ctx.db.insert("corners", { ...corner("bad"), sourceKind: "lines" as "arrows" });
      }),
    ).rejects.toThrow();
  });

  it("refuses a record vehicle with a maneuver outside the snapshot vocabulary", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.run(async (ctx) => {
        const cornerId = await ctx.db.insert("corners", corner("synthetic-corner"));
        await ctx.db.insert("records", {
          ...record(cornerId, "syn-2"),
          vehicles: [{ leg: null, maneuver: "DRIFTING" as "LEFT" }],
        });
      }),
    ).rejects.toThrow();
  });

  it("stores rooms, accounts and consents and finds them by their indexes", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const cornerId = await ctx.db.insert("corners", corner("synthetic-corner"));
      const roomId = await ctx.db.insert("rooms", {
        cornerId,
        kind: "public",
        keyHash: "a".repeat(64),
        expiresAt: Date.UTC(2030, 0, 1),
        live: { words: "a car turned left", progress: 0.5, engine: "voice", updatedAt: 1 },
      });
      const accountId = await ctx.db.insert("accounts", {
        cornerId,
        roomId,
        pile: "public",
        seat: "walker",
        fromLeg: "synthetic-n",
        movement: "LEFT",
        otherParty: "vehicle",
        movementKey: "synthetic-n:LEFT",
        monthBucket: "2026-12",
        engine: "typed",
        status: "pending",
        parseVersion: 1,
        kernelHash: "b".repeat(64),
      });
      await ctx.db.insert("consents", {
        accountId,
        publicCorner: true,
        storeWords: false,
        trainingDisclosed: true,
        version: 1,
      });

      const byKey = await ctx.db
        .query("rooms")
        .withIndex("by_keyHash", (q) => q.eq("keyHash", "a".repeat(64)))
        .unique();
      const expiring = await ctx.db
        .query("rooms")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.UTC(2031, 0, 1)))
        .collect();
      const byPile = await ctx.db
        .query("accounts")
        .withIndex("by_corner_pile_leg_movement", (q) =>
          q.eq("cornerId", cornerId).eq("pile", "public").eq("fromLeg", "synthetic-n"),
        )
        .collect();
      const byRoom = await ctx.db
        .query("accounts")
        .withIndex("by_room", (q) => q.eq("roomId", roomId))
        .collect();
      const byCornerRoom = await ctx.db
        .query("accounts")
        .withIndex("by_corner_room", (q) => q.eq("cornerId", cornerId).eq("roomId", roomId))
        .collect();
      expect(byKey?._id).toBe(roomId);
      expect([expiring.length, byPile.length, byRoom.length, byCornerRoom.length]).toEqual([
        1, 1, 1, 1,
      ]);
    });
  });

  it("refuses an account whose status is outside the four states", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.run(async (ctx) => {
        const cornerId = await ctx.db.insert("corners", corner("synthetic-corner"));
        const roomId = await ctx.db.insert("rooms", {
          cornerId,
          kind: "judge",
          keyHash: "c".repeat(64),
          expiresAt: 1,
        });
        await ctx.db.insert("accounts", {
          cornerId,
          roomId,
          pile: "judge",
          seat: "driver",
          fromLeg: "synthetic-n",
          movement: "RIGHT",
          movementKey: "synthetic-n:RIGHT",
          monthBucket: "2026-12",
          engine: "tap",
          status: "approved" as "published",
          parseVersion: 1,
          kernelHash: "d".repeat(64),
        });
      }),
    ).rejects.toThrow();
  });
});

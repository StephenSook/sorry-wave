import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

it("shows only the most recent published public movement, and retracts it on removal", async () => {
  // Synthetic test data. Deliberately order the legs differently from the insert order.
  const t = convexTest(schema, modules);
  const slug = "test";
  const newest = await t.run(async (ctx) => {
    const cornerId = await ctx.db.insert("corners", {
      slug,
      city: "Test",
      title: "Test",
      sourceKind: "arrows",
      legs: [],
      attribution: [],
      radiusM: 40,
      snapshotSha256: "test",
      judgeDoor: false,
      windowStart: "2020-01-01",
      windowEnd: "2020-01-02",
    });
    const add = async (
      fromLeg: string,
      pile: "public" | "judge",
      status: "published" | "pending",
    ) => {
      const roomId = await ctx.db.insert("rooms", {
        cornerId,
        kind: pile,
        keyHash: "test",
        expiresAt: 1,
      });
      return ctx.db.insert("accounts", {
        cornerId,
        roomId,
        pile,
        status,
        seat: "walker",
        engine: "typed",
        fromLeg,
        movement: "RIGHT",
        movementKey: fromLeg + ":RIGHT",
        monthBucket: "2020-01",
        kernelHash: "test",
        parseVersion: 1,
        wordsKept: "test words",
      });
    };
    await add("z", "public", "published");
    const id = await add("a", "public", "published");
    await add("b", "public", "pending");
    await add("c", "judge", "published");
    return id;
  });
  const read = () => t.query(api.corners.live, { slug });
  expect(await read()).toEqual({
    recordsTotal: 0,
    neighboursPublic: 2,
    byMovement: {},
    latestMovement: "a:RIGHT",
  });
  await t.run((ctx) => ctx.db.patch(newest, { status: "removed" }));
  expect(await read()).toEqual({
    recordsTotal: 0,
    neighboursPublic: 1,
    byMovement: {},
    latestMovement: "z:RIGHT",
  });
});

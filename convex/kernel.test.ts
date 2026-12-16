import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { fixtureKeys, fixtureRecords } from "../src/kernel/fixture";

describe("kernel", () => {
  it("selfTest runs the wasm kernel and matches a plain count on the fixture", async () => {
    const t = convexTest(schema, modules);
    const result = await t.query(api.kernel.selfTest, {});
    const records = fixtureRecords();
    const bruteForce = fixtureKeys().map(
      (key) =>
        records.filter((r) => r.fromLeg >= 0 && r.turn <= 3 && ((r.fromLeg << 8) | r.turn) === key)
          .length,
    );
    expect(result).toEqual({
      abiVersion: 1,
      buildSha256: KERNEL_SHA256,
      records: records.length,
      countsByKey: bruteForce,
      withinRadius40: records.length,
    });
  });
});

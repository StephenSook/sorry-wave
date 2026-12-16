// Checks anyone can run against the live backend. Each returns its own evidence, so the
// answer can be compared with an independent count.
import { v } from "convex/values";
import { query } from "./_generated/server";
import { getKernel } from "./kernel";
import { refuse } from "./rooms";
import { countSameMovements } from "../src/kernel/movements";

/** How many movement keys kernelParity checks when it is given none. */
const DEFAULT_KEYS = 3;
/** Most keys one call may ask about. */
const MAX_KEYS = 32;

/**
 * The geometry kernel's `sw_count_same_movement`, run here in Convex on the judge-door
 * corner's crash records, beside a plain count of the same records that does not use the
 * kernel. With no keys given it checks the corner's three most common movements (most
 * records first, then by key). e2e/kernel-parity.spec.ts runs the same count in a browser on
 * the same records and expects the same kernelHash and the same counts.
 *
 * `kernelHash` is the hash kernel/build.sh recorded for the committed .wasm file: the Convex
 * bundler hands over a compiled module, not its bytes, so it cannot be measured here (see
 * convex/kernel.ts). The browser measures the bytes it fetched. Null before the judge-door
 * corner is seeded.
 */
export const kernelParity = query({
  args: { keys: v.optional(v.array(v.string())) },
  returns: v.union(
    v.null(),
    v.object({
      slug: v.string(),
      kernelHash: v.string(),
      records: v.number(),
      keys: v.array(v.string()),
      counts: v.array(v.number()),
      recount: v.array(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.keys !== undefined && args.keys.length > MAX_KEYS) refuse("BAD_INPUT");
    const corners = await ctx.db.query("corners").collect();
    const corner = corners.find((c) => c.judgeDoor);
    if (corner === undefined) return null;
    const rows = await ctx.db
      .query("records")
      .withIndex("by_corner_movement", (q) => q.eq("cornerId", corner._id))
      .collect();
    const records = rows
      .filter((r) => !r.removed)
      .map((r) => ({ x: r.x, y: r.y, movementKey: r.movementKey }));

    const tally = new Map<string, number>();
    for (const r of records) {
      if (r.movementKey !== undefined)
        tally.set(r.movementKey, (tally.get(r.movementKey) ?? 0) + 1);
    }
    const keys =
      args.keys ??
      [...tally.entries()]
        .sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0))
        .slice(0, DEFAULT_KEYS)
        .map(([key]) => key);

    const { kernel, kernelHash } = await getKernel();
    return {
      slug: corner.slug,
      kernelHash,
      records: records.length,
      keys,
      counts: countSameMovements(kernel, corner.legs, records, keys),
      recount: keys.map((key) => tally.get(key) ?? 0),
    };
  },
});

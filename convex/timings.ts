import { ConvexError, v } from "convex/values";
import { ALLOWED } from "../src/telemetry";
import { mutation, query } from "./_generated/server";
import { rateLimiter } from "./limits";
import { timingName } from "./schema";

// One bounded row per name. The caller is anonymous and these samples are self-reported.
const WINDOW = 256;

export const record = mutation({
  args: { name: timingName, ms: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { name, ms }) => {
    if (!ALLOWED.attributes.duration_ms(ms)) throw new ConvexError("BAD_TIMING");
    if (!(await rateLimiter.limit(ctx, "timingGlobal")).ok) return false;
    const row = await ctx.db
      .query("timings")
      .withIndex("by_name", (q) => q.eq("name", name))
      .unique();
    if (row)
      await ctx.db.patch("timings", row._id, { samples: [...row.samples, ms].slice(-WINDOW) });
    else await ctx.db.insert("timings", { name, samples: [ms] });
    return true;
  },
});

/** Milliseconds for /proof, computed here, also sent to Sentry by the browser. */
export const p50 = query({
  args: {},
  returns: v.array(
    v.object({ name: timingName, n: v.number(), p50: v.union(v.number(), v.null()) }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db.query("timings").collect();
    return ALLOWED.timings.map((name) => {
      const sorted = rows.find((row) => row.name === name)?.samples.sort((a, b) => a - b) ?? [];
      const n = sorted.length;
      if (!n) return { name, n, p50: null };
      const lo = sorted[Math.floor((n - 1) / 2)];
      const hi = sorted[Math.floor(n / 2)];
      return { name, n, p50: lo + (hi - lo) / 2 };
    });
  },
});

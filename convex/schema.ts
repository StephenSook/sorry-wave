import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  healthChecks: defineTable({
    checkedAt: v.number(),
    source: v.string(),
  }).index("by_checkedAt", ["checkedAt"]),
});

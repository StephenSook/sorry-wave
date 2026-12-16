import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

describe("health", () => {
  it("status answers ok with no checks recorded", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.health.status)).toEqual({ ok: true, lastCheckedAt: null });
  });

  it("ping action records a check that status then reports", async () => {
    const t = convexTest(schema, modules);
    await t.action(internal.health.ping, {});
    const status = await t.query(api.health.status);
    expect(status.ok).toBe(true);
    expect(typeof status.lastCheckedAt).toBe("number");
  });

  it("record rejects an empty source", async () => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(internal.health.record, { source: "" })).rejects.toThrow(
      "source must be 1 to 64 characters",
    );
  });

  it("GET /health returns ok JSON", async () => {
    const t = convexTest(schema, modules);
    const response = await t.fetch("/health", { method: "GET" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

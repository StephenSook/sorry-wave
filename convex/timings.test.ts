import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

// Test data only. Freeze the clock so the bucket cannot refill during the test.
function setup() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
afterEach(() => {
  vi.useRealTimers();
});
const name = "stt.first_partial";

it("checks rejected samples leave each timing count at zero", async () => {
  const t = setup();
  const empty = await t.query(api.timings.p50);
  expect(empty).toHaveLength(5);
  for (const ms of [Infinity, -Infinity, NaN, -1]) {
    await expect(t.mutation(api.timings.record, { name, ms })).rejects.toThrow("BAD_TIMING");
  }
  // @ts-expect-error Test the validator at the public boundary.
  await expect(t.mutation(api.timings.record, { name: "test words", ms: 20 })).rejects.toThrow();
  // @ts-expect-error An extra text field must not enter storage.
  await expect(t.mutation(api.timings.record, { name, ms: 20, words: "test" })).rejects.toThrow();
  expect(await t.query(api.timings.p50)).toEqual(empty);
});

it("computes odd and even medians for each name separately", async () => {
  const t = setup();
  for (const ms of [50, 1, 5])
    expect(await t.mutation(api.timings.record, { name, ms })).toBe(true);
  expect(await t.query(api.timings.p50)).toContainEqual({ name, n: 3, p50: 5 });
  await t.mutation(api.timings.record, { name, ms: 11 });
  await t.mutation(api.timings.record, { name: "parse.movement", ms: 0 });
  const stats = await t.query(api.timings.p50);
  expect(stats).toContainEqual({ name, n: 4, p50: 8 });
  expect(stats).toContainEqual({ name: "parse.movement", n: 1, p50: 0 });
  expect(stats).toContainEqual({ name: "convex.save_account", n: 0, p50: null });
});

it("refuses a burst across names without storing the extra sample", async () => {
  const t = setup();
  for (let ms = 0; ms < 30; ms++)
    expect(await t.mutation(api.timings.record, { name, ms })).toBe(true);
  expect(await t.mutation(api.timings.record, { name: "corner.voice", ms: 42 })).toBe(false);
  expect(await t.query(api.timings.p50)).toContainEqual({ name: "corner.voice", n: 0, p50: null });
});

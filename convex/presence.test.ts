// Tests for "N here now" on a corner page (convex/presence.ts) on the Presence component.
// Rooms and corners here are SYNTHETIC.
import { convexTest } from "convex-test";
import presenceTest from "@convex-dev/presence/test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { Presence } from "@convex-dev/presence";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
import crons from "./crons";
import schema from "./schema";
import { modules } from "./test.setup";
import { rateLimiter as limits } from "./limits";
import {
  HERE_NOW_LIMIT,
  PRESENCE_DAILY_HEARTBEATS,
  PRESENCE_INTERVAL_MS,
  SWEEP_BATCH,
  presenceRoom,
} from "./presenceRules";

const SLUG = "chi-halsted-roosevelt";
const KEY_HASH = "a".repeat(64);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function cornerRow(slug: string, staging = false) {
  return {
    slug,
    title: "SYNTHETIC",
    city: "SYNTHETIC",
    sourceKind: "arrows" as const,
    radiusM: 40,
    legs: [],
    snapshotSha256: "0".repeat(64),
    windowStart: "2020-01-01",
    windowEnd: "2020-12-31",
    attribution: [],
    judgeDoor: false,
    ...(staging ? { staging: true as const } : {}),
  };
}

async function setup() {
  const t = convexTest(schema, modules);
  presenceTest.register(t);
  rateLimiter.register(t);
  await t.run(async (ctx) => {
    const cornerId = await ctx.db.insert("corners", cornerRow(SLUG));
    await ctx.db.insert("corners", cornerRow("ga-chastain-frey", true));
    // A judge room on the same corner, holding a key hash presence must never touch.
    await ctx.db.insert("rooms", {
      cornerId,
      kind: "judge",
      keyHash: KEY_HASH,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });
  });
  return t;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("presence", () => {
  it("presence never exposes a room key", async () => {
    const t = await setup();
    const beat = await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A });
    expect(beat).toEqual({ ok: true });
    const here = await t.query(api.presence.hereNow, { slug: SLUG });
    expect(here).toEqual({ count: 1, more: false });

    // The component's own tokens for this room and session, read straight from the component.
    const tokens = await t.run((ctx) =>
      new Presence(components.presence).heartbeat(
        ctx,
        presenceRoom(SLUG),
        A,
        A,
        PRESENCE_INTERVAL_MS,
      ),
    );
    const seen = JSON.stringify([beat, here]);
    for (const secret of [tokens.roomToken, tokens.sessionToken, KEY_HASH]) {
      expect(seen).not.toContain(secret);
    }

    // No presence function takes a room, a room key or a token: only the public corner slug.
    await expect(
      t.mutation(api.presence.heartbeat, {
        slug: SLUG,
        sessionId: B,
        roomToken: tokens.roomToken,
      } as never),
    ).rejects.toThrow();
    await expect(
      t.query(api.presence.hereNow, { roomToken: tokens.roomToken } as never),
    ).rejects.toThrow();
  });

  it("the count drops when a tab leaves", async () => {
    const t = await setup();
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A });
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: B });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 2,
      more: false,
    });

    await t.mutation(api.presence.leave, { slug: SLUG, sessionId: A });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 1,
      more: false,
    });
    // Leaving twice, or leaving with a session that never came, changes nothing.
    await t.mutation(api.presence.leave, { slug: SLUG, sessionId: A });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 1,
      more: false,
    });
  });

  it("the count drops when a tab stops sending heartbeats without saying goodbye", async () => {
    vi.useFakeTimers();
    const t = await setup();
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A });
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: B });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toMatchObject({ count: 2 });

    // B keeps beating; A goes silent. The component drops a session 2.5 intervals after its
    // last heartbeat.
    for (let elapsed = 0; elapsed < PRESENCE_INTERVAL_MS * 3; elapsed += PRESENCE_INTERVAL_MS) {
      vi.advanceTimersByTime(PRESENCE_INTERVAL_MS);
      await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: B });
      await t.finishInProgressScheduledFunctions();
    }
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 1,
      more: false,
    });
  });

  it("counts each corner on its own", async () => {
    const t = await setup();
    await t.run(async (ctx) => ctx.db.insert("corners", cornerRow("nyc-atlantic-flatbush")));
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A });
    await t.mutation(api.presence.heartbeat, { slug: "nyc-atlantic-flatbush", sessionId: B });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toMatchObject({ count: 1 });
    expect(await t.query(api.presence.hereNow, { slug: "nyc-atlantic-flatbush" })).toMatchObject({
      count: 1,
    });
  });

  it("refuses an unknown corner, a corner in its first seed and a malformed session id", async () => {
    const t = await setup();
    expect(await t.mutation(api.presence.heartbeat, { slug: "nowhere", sessionId: A })).toEqual({
      ok: false,
    });
    expect(
      await t.mutation(api.presence.heartbeat, { slug: "ga-chastain-frey", sessionId: A }),
    ).toEqual({ ok: false });
    expect(await t.query(api.presence.hereNow, { slug: "nowhere" })).toBeNull();
    expect(await t.query(api.presence.hereNow, { slug: "ga-chastain-frey" })).toBeNull();
    for (const sessionId of [
      "",
      "short",
      "x".repeat(200),
      "11111111-1111-4111-8111-11111111111!",
    ]) {
      expect(await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId })).toEqual({
        ok: false,
      });
    }
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 0,
      more: false,
    });
  });

  it("once the day's heartbeats are used up, a heartbeat is refused and nothing is written", async () => {
    const t = await setup();
    await t.run((ctx) => limits.limit(ctx, "presenceDaily", { count: PRESENCE_DAILY_HEARTBEATS }));
    expect(await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A })).toEqual({
      ok: false,
    });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 0,
      more: false,
    });
  });

  it("the daily sweep clears tabs that left without a goodbye, and leaves open tabs counted", async () => {
    vi.useFakeTimers();
    const t = await setup();
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: A });
    await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: B });
    // A goes silent until the component times it out; B keeps beating.
    for (let elapsed = 0; elapsed < PRESENCE_INTERVAL_MS * 3; elapsed += PRESENCE_INTERVAL_MS) {
      vi.advanceTimersByTime(PRESENCE_INTERVAL_MS);
      await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: B });
      await t.finishInProgressScheduledFunctions();
    }
    expect(await t.mutation(internal.presence.sweep, {})).toEqual({ removed: 1, more: false });
    expect(await t.mutation(internal.presence.sweep, {})).toEqual({ removed: 0, more: false });
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: 1,
      more: false,
    });
    expect(crons.crons["presence sweep"]).toMatchObject({ name: "presence:sweep" });
  });

  it("a sweep clears one batch per run and schedules the next, so no run grows unbounded", async () => {
    const t = await setup();
    const room = presenceRoom(SLUG);
    // SWEEP_BATCH + 1 tabs that joined and then dropped, straight through the component.
    await t.run(async (ctx) => {
      const p = new Presence(components.presence);
      for (let i = 0; i <= SWEEP_BATCH; i++) {
        const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
        const { sessionToken } = await p.heartbeat(ctx, room, id, id, PRESENCE_INTERVAL_MS);
        await p.disconnect(ctx, sessionToken);
      }
    });
    const scheduled = () =>
      t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).filter(
          (f) => f.name === "presence:sweep",
        ),
      );
    expect(await t.mutation(internal.presence.sweep, {})).toEqual({
      removed: SWEEP_BATCH,
      more: true,
    });
    expect(await scheduled()).toHaveLength(1);
    expect(await t.mutation(internal.presence.sweep, {})).toEqual({ removed: 1, more: false });
    expect(await scheduled()).toHaveLength(1);
    const left = await t.run((ctx) =>
      new Presence(components.presence).listRoom(ctx, room, false, SWEEP_BATCH * 2),
    );
    expect(left).toEqual([]);
  });

  it("stops counting at the limit and says there are more", async () => {
    const t = await setup();
    for (let i = 0; i < HERE_NOW_LIMIT + 1; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      expect(await t.mutation(api.presence.heartbeat, { slug: SLUG, sessionId: id })).toEqual({
        ok: true,
      });
    }
    expect(await t.query(api.presence.hereNow, { slug: SLUG })).toEqual({
      count: HERE_NOW_LIMIT,
      more: true,
    });
  });
});

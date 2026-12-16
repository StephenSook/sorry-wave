import { createHash } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { expect, test } from "@playwright/test";

// Weekly: proves the AssemblyAI account behind voice is still funded, through the site's
// own public route and with no key in CI. A balance cannot be read with the key the site
// holds, so this asks for its effect instead: one paid call to the model street check
// (convex/gateway.ts) must come back with a checked street, and the day's spend counter
// must move. An unfunded or refused account returns UPSTREAM instead. Costs well under
// a cent. The sentence is TEST DATA from convex/gateway.test.ts.

const SAID = "A car coming down on Frey was turning right and almost hit me.";
const KEY_HASH = createHash("sha256").update("sorry-wave weekly funding check").digest("hex");

test(
  "a paid model check returns a checked street and the spend counter moves",
  { tag: "@weekly" },
  async ({ baseURL }) => {
    const cloud = new URL(baseURL!).origin.replace(/\.convex\.site$/, ".convex.cloud");
    const client = new ConvexHttpClient(cloud);
    const spend = async () => {
      const usage = (await client.query(anyApi.speech!.usage!, {})) as {
        chargedMicroUsd: number | null;
      };
      return usage.chargedMicroUsd ?? 0;
    };

    const before = await spend();
    const result = (await client.action(anyApi.gateway!.check!, {
      keyHash: KEY_HASH,
      corner: "ga-chastain-frey",
      text: SAID,
    })) as { ok: boolean; reason?: string; fromStreet?: string };
    // OFF means SW_GATEWAY is unset in production, so funding cannot be tested this way.
    expect(result, "the model check did not return a checked street").toMatchObject({
      ok: true,
      fromStreet: "frey",
    });
    // The counter is per day. If the window rolled over between the reads it now holds only
    // this call, which differs from `before` unless the old window held exactly one charge of
    // the same size; that rare case fails this check, and a rerun settles it.
    const after = await spend();
    expect(after, "the paid call did not move the spend counter").not.toBe(before);
    expect(after).toBeGreaterThan(0);
  },
);

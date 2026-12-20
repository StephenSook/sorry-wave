import { createHash } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { expect, test } from "@playwright/test";
import { CHI, TEXT, WEST_ON_ROOSEVELT, save, typeAndDraw } from "../e2e/loop-page";

// The typed path on the deployed site, end to end: a typed sentence is drawn, saved and
// lands on the crash records on file, with no request from the browser to AssemblyAI. It
// saves in the judge room with "Show it on the public corner" unticked, so the account never
// counts on a public corner, then removes it with the page's own device key: the account is
// marked removed and its words deleted (removeMine). TEXT is TEST DATA.
//
// The removal is an afterEach hook, not a finally block, so it also runs when the test times
// out: Playwright then gives the hook its own time with the page still open, while a finally
// block finds the page already closing and removes nothing. A stopped job or a browser that
// crashed can still leave the story. It is private, so no public page shows it or counts it.

test.describe("the typed path", () => {
  /** The deployment under test. Set just before the test types, so there is nothing to undo before. */
  let client: ConvexHttpClient | undefined;
  let landed = false;

  test.beforeEach(() => {
    client = undefined;
    landed = false;
  });

  test.afterEach(async ({ page }) => {
    if (client === undefined) return;
    const loop = page.getByTestId("loop");
    // A slow save can land after the test gave up, so wait for it, then fall back to the
    // room's own record of what landed there.
    await expect(loop)
      .toHaveAttribute("data-account", /.+/, { timeout: 10_000 })
      .catch(() => undefined);
    const stored = await page.evaluate((slug) => {
      const room = window.localStorage.getItem(`sw:room:${slug}:judge`);
      return { key: window.localStorage.getItem("sw:device"), room };
    }, CHI);
    // A story that landed needs this browser's device key to be taken back.
    if (landed)
      expect(stored.key, "a landed story with no device key to take it back").not.toBeNull();
    if (stored.key === null) return;
    const keyHash = createHash("sha256").update(stored.key).digest("hex");
    let accountId = await loop.getAttribute("data-account");
    if (accountId === null && stored.room !== null) {
      const { roomId } = JSON.parse(stored.room) as { roomId: string };
      const room = (await client.query(anyApi.rooms!.current!, { roomId, keyHash })) as {
        live: { landed?: { accountId: string } } | null;
      } | null;
      accountId = room?.live?.landed?.accountId ?? null;
    }
    // A story that landed must be found and taken back, or the judge room keeps it.
    if (landed) expect(accountId, "a landed story that cannot be found").not.toBeNull();
    if (accountId === null) return;
    const removed = await client.mutation(anyApi.accounts!.removeMine!, { accountId, keyHash });
    expect(removed).toEqual({ removed: true });
  });

  test("lands on the records on file, and its account is removed", async ({
    page,
    context,
    baseURL,
  }) => {
    const partner: string[] = [];
    await context.route(/assemblyai\.com/, async (route) => {
      partner.push(route.request().url());
      await route.abort();
    });
    const sockets: string[] = [];
    page.on("websocket", (ws) => sockets.push(ws.url()));

    await page.goto(`/c/${CHI}?nointro&judge`);
    const loop = page.getByTestId("loop");
    await expect(loop).toHaveAttribute("data-ready", "true", { timeout: 20_000 });

    // Write only to the deployment under test: the page saves through its own Convex socket,
    // so check that socket's host before typing, and clean up through the same host.
    const expected = new URL(baseURL!).host.replace(/\.convex\.site$/, ".convex.cloud");
    const backend = sockets
      .map((url) => new URL(url).host)
      .find((h) => h.endsWith(".convex.cloud"));
    expect(backend, "the page opened no Convex socket").toBe(expected);
    await expect(
      page.getByText("Judge room. Saving here adds 0 to the public count."),
    ).toBeVisible();

    client = new ConvexHttpClient(`https://${backend}`);
    await typeAndDraw(page, TEXT);
    await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
    await save(page, false);

    const arrow = page.getByTestId("voice-arrow");
    await expect(arrow).toHaveAttribute("data-look", "landed", { timeout: 15_000 });
    landed = true;
    await expect(arrow).toHaveAttribute("data-engine", "typed");
    const same = page.getByText(/^Same way as (\d+) on file$/);
    await expect(same).toBeVisible();
    const match = /(\d+)/.exec((await same.textContent()) ?? "");
    expect(Number(match?.[1])).toBeGreaterThan(0);
    expect(partner).toEqual([]);
  });
});

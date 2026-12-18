import { randomBytes } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { expect, test } from "@playwright/test";
import { CHI } from "../e2e/loop-page";
import { collect, expectClean, writesIn } from "./clean";

// The judge room's big screen on the deployed site: a real judge room at the judge door renders,
// with no console error and no failed request. A page opens its room only on first use (to tell
// a story), so this opens one through the deployment's own backend with a fresh random device
// key, as a judge's phone would, and tells no story in it. The page itself must write nothing:
// its socket sends no mutation and no action, so no heartbeat (NO_PRESENCE_KEY is set for every
// test, playwright.live.config.ts) and no story. The room expires on its own after a day
// (ROOM_TTL_MS in convex/rooms.ts). A room code that is no room's id is checked in the local
// suite (e2e/room-code.spec.ts), never here, so no deploy sends an error on purpose.

test("a judge room's screen renders clean, and the page writes nothing", async ({
  page,
  baseURL,
}) => {
  const backend = new URL(baseURL!).host.replace(/\.convex\.site$/, ".convex.cloud");
  expect(backend, "LIVE_URL is not a .convex.site address").toMatch(/\.convex\.cloud$/);
  const client = new ConvexHttpClient(`https://${backend}`);
  const keyHash = randomBytes(32).toString("hex");
  const { roomId } = (await client.mutation(anyApi.rooms!.open!, {
    cornerSlug: CHI,
    keyHash,
    kind: "judge",
  })) as { roomId: string };

  const writes: string[] = [];
  const sockets: string[] = [];
  page.on("websocket", (ws) => {
    sockets.push(new URL(ws.url()).host);
    ws.on("framesent", (frame) => {
      const text = typeof frame.payload === "string" ? frame.payload : frame.payload.toString();
      writes.push(...writesIn(text));
    });
  });
  const problems = collect(page);

  await page.goto(`/c/${CHI}/r/${roomId}`);
  // An idle room shows the corner's drawing, and beside it an empty screen that fills with the
  // words of a story as one is told: no line that the room is gone, ended or did not load.
  // data-room says the room query answered, with a judge room (not loading, gone or ended).
  await expect(page.getByTestId("room-screen")).toHaveAttribute("data-room", "judge", {
    timeout: 20_000,
  });
  await expect(page.getByRole("region", { name: "Corner drawing" })).toBeVisible();
  for (const line of ["This room is gone.", "This room has ended.", "This room did not load."])
    await expect(page.getByText(line)).toHaveCount(0);
  await expectClean(page, problems);
  // The screen read the room through this deployment's own backend, and wrote nothing.
  expect(sockets).toContain(backend);
  expect(writes).toEqual([]);
});

import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { CONVEX_URL } from "./urls";

// Like two-tabs.spec.ts, exercise the browser client directly until the room has controls.
// TEST DATA only. The microphone and mint are stubs. No audio or paid request leaves the page.
test("typed and tap saves still land after a speech mint fails", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(
    async ({ url, keyHash }) => {
      const streamPath = "/src/speech/stream.ts";
      const clientPath = "/e2e/browser/room-client.ts";
      const { startSpeech } = (await import(
        /* @vite-ignore */ streamPath
      )) as typeof import("../src/speech/stream");
      const { connect } = (await import(
        /* @vite-ignore */ clientPath
      )) as typeof import("./browser/room-client");
      const client = connect(url);
      try {
        const { roomId } = (await client.run("rooms:open", {
          keyHash,
          cornerSlug: "chi-halsted-roosevelt",
          kind: "judge",
        })) as { roomId: string };
        let closed = false;
        const events: string[] = [];
        const session = await startSpeech({
          keyterms: [],
          openMic: async () => ({
            sampleRate: 48000,
            close: async () => {
              closed = true;
            },
          }),
          mint: async () => ({ ok: false, reason: "UPSTREAM" }),
          dispatch: (event) => events.push(event.type),
        });
        const saved = [];
        for (const engine of ["typed", "tap"]) {
          const common = { roomId, keyHash, engine };
          await client.run("rooms:pushPartial", {
            ...common,
            words: "",
            fromLeg: "roosevelt-w",
            movement: "LEFT",
            progress: 0.9,
          });
          const account = (await client.run("accounts:add", {
            ...common,
            text: "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.",
            consent: { publicCorner: false, storeWords: false, trainingDisclosed: true },
          })) as { accountId: string; movement: string };
          await client.run("accounts:removeMine", { accountId: account.accountId, keyHash });
          saved.push([engine, account.movement]);
        }
        return { failed: session === null, closed, events, saved };
      } finally {
        await client.close();
      }
    },
    { url: CONVEX_URL, keyHash: randomBytes(32).toString("hex") },
  );
  expect(result).toEqual({
    failed: true,
    closed: true,
    events: ["connecting", "mint_refused"],
    saved: [
      ["typed", "LEFT"],
      ["tap", "LEFT"],
    ],
  });
});

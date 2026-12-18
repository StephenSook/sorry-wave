import { expect, test, type Page } from "@playwright/test";
import { NO_PRESENCE_KEY } from "../src/components/presenceSkip";
import { PROD_URL } from "./urls";

// The live smoke suite sets NO_PRESENCE_KEY so its page loads spend none of the day's "here now"
// heartbeats (src/components/presenceSkip.ts). This counts the heartbeat mutations a corner page
// sends over the Convex websocket: one without the key, then none with it. The first count is
// the control: it proves the counter sees heartbeats, so the zero after it means something.
// It runs on the production build: the dev server's StrictMode mounts the page twice, so there
// one load sends two heartbeats.
test.use({ baseURL: PROD_URL });

const CORNER = "/c/chi-halsted-roosevelt";
const HEARTBEAT = '"udfPath":"presence:heartbeat"';

/** Counts the frames this page sends to Convex, and how many of them are heartbeats. */
function countFrames(page: Page) {
  const sent = { all: 0, heartbeats: 0 };
  page.on("websocket", (ws) => {
    ws.on("framesent", (frame) => {
      sent.all++;
      if (typeof frame.payload === "string" && frame.payload.includes(HEARTBEAT)) {
        sent.heartbeats++;
      }
    });
  });
  return sent;
}

test("a corner page sends one heartbeat, and none once the no-presence key is set", async ({
  page,
  browser,
  baseURL,
}) => {
  const plain = countFrames(page);
  const start = Date.now();
  await page.goto(CORNER);
  await expect(page.getByText(/^\d+\+? here now$/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => plain.heartbeats).toBe(1);
  const counted = Date.now() - start;

  const context = await browser.newContext({
    baseURL,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL ?? "").origin,
          localStorage: [{ name: NO_PRESENCE_KEY, value: "1" }],
        },
      ],
    },
  });
  try {
    const flagged = await context.newPage();
    const skipped = countFrames(flagged);
    await flagged.goto(CORNER);
    await expect(flagged.getByTestId("loop")).toHaveAttribute("data-ready", "true", {
      timeout: 15_000,
    });
    // Twice as long as the page above took to count itself, and at least 5 s.
    await flagged.waitForTimeout(Math.max(5_000, 2 * counted));
    // The socket was up and the counter attached: the page sent other frames.
    expect(skipped.all).toBeGreaterThan(0);
    expect(skipped.heartbeats).toBe(0);
    await expect(flagged.getByText(/here now$/)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

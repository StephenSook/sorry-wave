import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { CONVEX_URL } from "./urls";

// A room code from the address that is no room's id (a link cut short, a typo, an id from
// another table) must read as a gone room: no query throws, so nothing reaches Sentry. The app
// is built with a Sentry DSN on a fake ingest origin, as e2e/sentry-replay.spec.ts does, into a
// temporary folder that vite preview serves on loopback: a page the test fulfills itself counts
// as a public page, and Chrome then blocks its socket to the local backend.
const ingest = "https://ingest.invalid";
const PORT = 4998;
const origin = `http://127.0.0.1:${PORT}`;
const SLUG = "chi-halsted-roosevelt";

/** Builds the app with Sentry on and serves it on loopback. Returns the server to close. */
async function serveWithSentry(outDir: string) {
  const { build, preview } = await import("vite");
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  await build({
    configFile: false,
    mode: "room-code-test",
    envFile: false,
    logLevel: "error",
    define: {
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify("https://public@ingest.invalid/1"),
      "import.meta.env.VITE_CONVEX_URL": JSON.stringify(CONVEX_URL),
    },
    plugins: [tailwindcss()],
    build: { outDir, emptyOutDir: true },
  });
  return preview({
    configFile: false,
    logLevel: "error",
    build: { outDir },
    preview: { port: PORT, strictPort: true, host: "127.0.0.1" },
  });
}

function decode(bytes: Buffer) {
  return (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
}

/** Keeps every envelope the page sends to Sentry, and every console error or failed request. */
async function watch(page: Page) {
  const envelopes: string[] = [];
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 160)));
  page.on("requestfailed", (r) => {
    if (new URL(r.url()).origin !== ingest) problems.push(`failed: ${r.url()}`);
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === ingest) {
      const body = request.postDataBuffer();
      if (body?.length) envelopes.push(decode(body));
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "POST, OPTIONS",
        },
        body: "{}",
      });
    }
    return route.continue();
  });
  // An error or a replay is an envelope item of that type; page-load traces are not counted.
  const errors = () => envelopes.filter((e) => /"type":"(event|replay_event)"/.test(e));
  return { envelopes, errors, problems };
}

test("a room code that is no room's id shows the room as gone and sends no error to Sentry", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const outDir = await mkdtemp(join(tmpdir(), "sw-room-code-"));
  const server = await serveWithSentry(outDir);
  test.info().attach("served", { body: origin });
  try {
    await check(page);
  } finally {
    await new Promise<void>((done) => server.httpServer.close(() => done()));
    await rm(outDir, { recursive: true, force: true });
  }
});

async function check(page: Page) {
  const client = new ConvexHttpClient(CONVEX_URL);
  const pile = await client.query(api.corners.pile, { slug: SLUG });
  const recordId = pile?.records[0]?._id;
  expect(recordId, "a record id: a well-formed id from another table").toBeTruthy();
  const { roomId } = await client.mutation(api.rooms.open, {
    cornerSlug: SLUG,
    keyHash: randomBytes(32).toString("hex"),
    kind: "public",
  });
  const { envelopes, errors, problems } = await watch(page);

  for (const code of ["stylecheckgone", roomId.slice(0, -1), String(recordId)]) {
    await page.goto(`${origin}/c/${SLUG}/r/${code}`);
    await expect(page.getByText("This room is gone.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("room-screen")).toHaveAttribute("data-room", "gone");
    await expect(page.getByText("This room did not load.")).toHaveCount(0);
  }
  // A real room still loads: its query answers with the public room, and no gone or failed line.
  await page.goto(`${origin}/c/${SLUG}/r/${roomId}`);
  await expect(page.getByTestId("room-screen")).toHaveAttribute("data-room", "public", {
    timeout: 20_000,
  });
  await expect(page.getByText(/^This room (is gone|did not load)\.$/)).toHaveCount(0);

  await page.waitForTimeout(2_000);
  expect(errors()).toEqual([]);
  expect(problems).toEqual([]);

  // Not vacuous: an error thrown on purpose in the same page reaches the fake ingest as an
  // error event (src/sentry.ts sends every exception's message as "Browser error").
  expect(envelopes).toEqual([]);
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("room-code control");
    }, 0);
  });
  await expect.poll(() => errors().length, { timeout: 15_000 }).toBe(1);
  expect(errors()[0]).toContain("Browser error");
}

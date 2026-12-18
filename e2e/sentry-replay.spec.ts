import { expect, test } from "@playwright/test";
import { gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

// Test data and a fake ingest origin. No real project or backend is used.
const phrase = "The blue car had plate SW12345";
const ingest = "https://ingest.invalid";
const origin = "https://app.invalid";

// Replay may compress the recording separately, after its segment header.
function decode(bytes: Buffer) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return gunzipSync(bytes);
  if (bytes[0] === 0x78) return inflateSync(bytes);
  if (bytes[0] === 0x7b || bytes[0] === 0x5b) return bytes;
  return inflateRawSync(bytes);
}

function inspectReplay(body: Buffer) {
  const prefix = body.toString("utf8");
  expect(prefix).toContain('"type":"replay_event"');
  expect(prefix).toContain('"type":"replay_recording"');
  const lines = prefix.split("\n", 5);
  expect(lines).toHaveLength(5);
  const event = JSON.parse(lines[2]);
  expect(event.error_ids.length).toBeGreaterThan(0);
  const offset = Buffer.byteLength(lines.join("\n") + "\n");
  const recording = decode(body.subarray(offset)).toString("utf8");
  const events: { type: number; data?: { source?: number; text?: string } }[] =
    JSON.parse(recording);
  console.log("Scanned replay bytes and recording events", body.length, events.length);
  expect(events.some((e) => e.type === 2)).toBe(true);
  // A masked input update proves the recorder saw the typing.
  expect(
    events.some((e) => e.type === 3 && e.data?.source === 5 && /^\*+$/.test(e.data.text ?? "")),
  ).toBe(true);
  expect(prefix + recording).not.toContain(phrase);
  expect(prefix + recording).not.toContain("SW12345");
}

test("only an error sends a masked replay, including a real input update", async ({ page }) => {
  // Build the app in memory with the recorder switch on. The regular production
  // build stays off. No shared dist directory or test-only production route.
  const { build } = await import("vite");
  // Tailwind's plugin reads src/index.css as the real build does: without it, Vite reads the
  // `source(".")` on its tailwindcss import as a media query, and the CSS minifier rejects it.
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  const result = await build({
    configFile: false,
    mode: "replay-test",
    envFile: false,
    logLevel: "error",
    define: {
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify("https://public@ingest.invalid/1"),
      "import.meta.env.VITE_CONVEX_URL": '""',
    },
    plugins: [
      tailwindcss(),
      {
        name: "observe-replay-start",
        transform(code, id) {
          if (id.endsWith("/src/main.tsx"))
            return (
              code +
              '\nSentry.getClient()?.on("replayStart", () => document.documentElement.dataset.recording = "yes");'
            );
        },
      },
    ],
    build: { write: false },
  });
  const files = new Map<string, string | Buffer>();
  for (const output of Array.isArray(result) ? result : [result]) {
    if (!("output" in output)) throw new Error("Missing test build");
    for (const item of output.output) {
      files.set("/" + item.fileName, item.type === "chunk" ? item.code : Buffer.from(item.source));
    }
  }
  const envelopes: Buffer[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === ingest) {
      const body = request.postDataBuffer();
      if (body?.length) envelopes.push(body);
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
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const body = files.get(path);
    if (url.origin !== origin || !body) return route.abort();
    const contentType = path.endsWith(".js")
      ? "application/javascript"
      : path.endsWith(".css")
        ? "text/css"
        : path.endsWith(".woff2")
          ? "font/woff2"
          : "text/html";
    return route.fulfill({ body, contentType });
  });
  await page.goto(origin);
  await expect(page.locator("html")).toHaveAttribute("data-recording", "yes");
  // This checkout has no story textbox. Add a test input inside the live DOM.
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.id = "test-story";
    const echo = document.createElement("p");
    echo.id = "test-echo";
    input.oninput = () => {
      echo.textContent = input.value;
      echo.title = input.value;
    };
    document.body.append(input, echo);
  });
  await page.locator("#test-story").pressSequentially(phrase);
  await expect(page.locator("#test-story")).toHaveValue(phrase);
  await expect(page.locator("#test-echo")).toHaveText(phrase);
  const replays = () =>
    envelopes.map(decode).filter((body) => body.includes('"type":"replay_recording"'));
  expect(replays()).toHaveLength(0);
  await page.evaluate((text) => {
    setTimeout(() => {
      throw new Error(text);
    }, 0);
  }, phrase);
  await expect.poll(() => replays().length, { timeout: 15000 }).toBeGreaterThan(0);
  expect(envelopes.some((body) => decode(body).includes("Browser error"))).toBe(true);
  for (const body of envelopes) expect(decode(body).toString("utf8")).not.toContain("SW12345");
  for (const body of replays()) inspectReplay(body);
});

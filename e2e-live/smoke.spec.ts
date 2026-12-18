import { expect, test, type APIRequestContext } from "@playwright/test";
import { collect, expectClean } from "./clean";

// Smoke test for the deployed site. It runs at the end of `npm run deploy`, daily
// from .github/workflows/live.yml, and by hand with `npm run e2e:live` (LIVE_URL
// picks the target). Per deploy the home page and a stories page load once each here; the
// tests marked @daily load a page again, so only the daily Live run has them.

/** The deployment name, read from the live host, e.g. "moonlit-salmon-276". */
function deploymentName(baseURL: string | undefined): string {
  const host = new URL(baseURL ?? "").hostname;
  const match = host.match(/^([a-z]+-[a-z]+-\d+)\.convex\.site$/);
  if (!match) throw new Error(`LIVE_URL host is not a .convex.site deployment: ${host}`);
  return match[1];
}

/** Path of the entry script named in the served index.html. */
async function entryScriptPath(request: APIRequestContext): Promise<string> {
  const html = await (await request.get("/")).text();
  const match = html.match(/src="(\/assets\/[^"]+\.js)"/);
  if (!match) throw new Error("No entry script found in index.html");
  return match[1];
}

test("home: title, heading, backend status, this deployment's backend only, and clean", async ({
  page,
  baseURL,
}) => {
  const problems = collect(page);
  const hosts: string[] = [];
  page.on("websocket", (ws) => hosts.push(new URL(ws.url()).hostname));
  await page.goto("/");
  await expect(page).toHaveTitle("Sorry Wave");
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
  await expect(page.getByTestId("backend-status")).toHaveAttribute("data-state", "ok");
  // The page talks to this deployment's backend and nothing else.
  const convexHosts = [...new Set(hosts.filter((h) => h.endsWith(".convex.cloud")))];
  expect(convexHosts).toEqual([`${deploymentName(baseURL)}.convex.cloud`]);
  await expectClean(page, problems);
});

test("health route answers ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

/** The max-age in a Cache-Control header, or -1 when there is none. */
function maxAge(cacheControl: string | undefined): number {
  const match = (cacheControl ?? "").match(/max-age=(\d+)/);
  return match ? Number(match[1]) : -1;
}

// The component asks for "immutable" too, but Convex's CDN drops that token, so the test
// checks the part that reaches the browser: hashed files for a year, the page never.
test("hashed assets are cached for a year and the page is not cached", async ({ request }) => {
  const path = await entryScriptPath(request);
  const asset = await request.get(path);
  expect(asset.status()).toBe(200);
  expect(maxAge(asset.headers()["cache-control"])).toBeGreaterThanOrEqual(31536000);
  const page = await request.get("/");
  expect(maxAge(page.headers()["cache-control"])).toBe(0);
});

// The deploy workflow checks that the sha is the commit it just deployed; this checks
// the shape every day, so a deploy that lost the file or its sha cannot go unseen.
test("status.json names a full commit SHA and is not cached", async ({ request }) => {
  const response = await request.get("/status.json");
  expect(response.status()).toBe(200);
  expect(maxAge(response.headers()["cache-control"])).toBe(0);
  const status = await response.json();
  expect(Object.keys(status).sort()).toEqual(["builtAt", "sha"]);
  expect(status.sha).toMatch(/^[0-9a-f]{40}$/);
  expect(Number.isNaN(Date.parse(status.builtAt))).toBe(false);
});

test("source maps are not served", async ({ request }) => {
  const path = await entryScriptPath(request);
  const body = await (await request.get(path)).text();
  expect(body).not.toContain("sourceMappingURL");
  const map = await request.get(`${path}.map`);
  expect(map.status()).toBe(404);
});

test("deep links serve the app, and the stories page is clean", async ({ page }) => {
  const problems = collect(page);
  const response = await page.goto("/c/nyc-atlantic-flatbush/stories");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Stories" })).toBeVisible();
  await expect(page.getByTestId("corner-label")).toHaveText(
    "That corner: Atlantic Ave x and Flatbush Ave",
  );
  // The stories list loads from this deployment: real stories, or its plain empty line.
  await expect(
    page
      .locator("[data-story]")
      .first()
      .or(page.getByText(/^No stories are public here yet\./)),
  ).toBeVisible();
  await expectClean(page, problems);
});

test("/stats opens the R crash report", async ({ page }) => {
  await page.goto("/stats");
  await expect(page).toHaveURL(/\/stats\/report\.html$/);
  await expect(page).toHaveTitle("Crash records by movement | Sorry Wave");
});

test("an unknown address serves the app's own 404 page", async ({ page }) => {
  const response = await page.goto("/corner/not-a-real-corner");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/corner\/not-a-real-corner$/);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
});

for (const width of [390, 1360]) {
  test(`no console errors at ${width} px`, { tag: "@daily" }, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(page.getByTestId("backend-status")).toHaveAttribute("data-state", "ok");
    expect(errors).toEqual([]);
  });
}

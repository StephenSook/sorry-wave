import { expect, test, type APIRequestContext } from "@playwright/test";

// Smoke test for the deployed site. CI runs it after every deploy to main;
// run it by hand with `npm run e2e:live` (LIVE_URL picks the target).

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

test("title, home heading and backend status", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Sorry Wave");
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
  await expect(page.getByTestId("backend-status")).toHaveAttribute("data-state", "ok");
});

test("health route answers ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test("entry script targets this deployment and is cached as immutable", async ({
  request,
  baseURL,
}) => {
  const path = await entryScriptPath(request);
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("immutable");
  const body = await response.text();
  expect(body).toContain(`${deploymentName(baseURL)}.convex.cloud`);
});

test("source maps are not served", async ({ request }) => {
  const path = await entryScriptPath(request);
  const body = await (await request.get(path)).text();
  expect(body).not.toContain("sourceMappingURL");
  const map = await request.get(`${path}.map`);
  expect(map.status()).toBe(404);
});

test("deep links serve the app", async ({ page }) => {
  const response = await page.goto("/c/nyc-atlantic-flatbush/stories");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Stories" })).toBeVisible();
  await expect(page.getByTestId("corner-label")).toHaveText(
    "That corner: Atlantic Ave x Flatbush Ave",
  );
});

test("an unknown address serves the app's own 404 page", async ({ page }) => {
  const response = await page.goto("/corner/not-a-real-corner");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
});

for (const width of [390, 1360]) {
  test(`no console errors at ${width} px`, async ({ page }) => {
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

import { expect, test, type Page } from "@playwright/test";

// Every page a judge can reach, loaded cold on the deployed site, must log no console
// error and fail no request. The voice and AR paths need a microphone or a phone, so
// this covers what a visitor sees before pressing anything.
const CORNERS = [
  "chi-halsted-roosevelt",
  "ga-chastain-frey",
  "ga-frey-skipspann",
  "nyc-atlantic-flatbush",
];
const ROUTES = [
  "/",
  ...CORNERS.flatMap((c) => [`/c/${c}`, `/c/${c}/stories`]),
  "/proof",
  "/about",
  "/nope",
];

function collect(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => {
    // Navigating away aborts requests still in flight; that is not a failure of the page.
    if (r.failure()?.errorText !== "net::ERR_ABORTED") {
      problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
    }
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("/nope")) {
      problems.push(`http ${r.status()}: ${r.url()}`);
    }
  });
  return problems;
}

for (const route of ROUTES) {
  test(`no console error or failed request at ${route}`, async ({ page }) => {
    const problems = collect(page);
    await page.goto(route);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    // The site answers 200 for every path and draws its own 404, so a heading alone proves
    // nothing: a corner missing from the route table renders "Page not found" with no error.
    if (route === "/nope") await expect(heading).toHaveText("Page not found");
    else await expect(heading).not.toHaveText("Page not found");
    // Parts below the fold (the time view, the lidar floor) load as they scroll in.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
    // Every part a judge can reach is built: no page shows an empty "Not built yet" frame.
    await expect(page.getByText(/not built yet/i)).toHaveCount(0);
  });
}

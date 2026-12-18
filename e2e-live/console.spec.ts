import { expect, test, type Page } from "@playwright/test";
import { collect, expectClean } from "./clean";

// Every page a judge can reach, loaded cold on the deployed site, must log no console
// error and fail no request. The voice and AR paths need a microphone or a phone, so
// this covers what a visitor sees before pressing anything.
const CORNERS = [
  "chi-halsted-roosevelt",
  "ga-chastain-frey",
  "ga-frey-skipspann",
  "nyc-atlantic-flatbush",
];

/** The corner page each deploy loads, and the one page in the suite that counts itself. */
const PRESENCE_ROUTE = "/c/ga-chastain-frey";

// Per deploy, each kind of page loads once in the whole suite: the corner page here, its stories
// and the home page in smoke.spec.ts, /proof in proof.spec.ts, /about and the 404 here. The
// routes marked daily repeat a kind, so only the daily Live run loads them: scripts/deploy.sh
// leaves @daily out, which keeps each deploy's reads of the corner data small.
const ROUTES: { route: string; daily: boolean }[] = [
  { route: "/", daily: true },
  ...CORNERS.flatMap((c) => [
    { route: `/c/${c}`, daily: `/c/${c}` !== PRESENCE_ROUTE },
    { route: `/c/${c}/stories`, daily: true },
  ]),
  { route: "/proof", daily: true },
  { route: "/about", daily: false },
  { route: "/nope", daily: false },
];

async function expectPageClean(page: Page, route: string) {
  const problems = collect(page);
  await page.goto(route);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toBeVisible();
  // The site answers 200 for every path and draws its own 404, so a heading alone proves
  // nothing: a corner missing from the route table renders "Page not found" with no error.
  if (route === "/nope") await expect(heading).toHaveText("Page not found");
  else await expect(heading).not.toHaveText("Page not found");
  await expectClean(page, problems);
}

for (const { route, daily } of ROUTES) {
  if (route === PRESENCE_ROUTE) continue;
  test(
    `no console error or failed request at ${route}`,
    { tag: daily ? ["@daily"] : [] },
    async ({ page }) => {
      await expectPageClean(page, route);
    },
  );
}

// The one live presence check. Every other test opens its pages with NO_PRESENCE_KEY set
// (playwright.live.config.ts), so they spend none of the day's heartbeats; this one clears it,
// and its tab must count itself. Once the day's PRESENCE_DAILY_HEARTBEATS are spent the count
// hides and this fails, which is worth knowing: real visitors are not being counted either.
test.describe(() => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test(`no console error or failed request at ${PRESENCE_ROUTE}, and the tab counts itself here now`, async ({
    page,
  }) => {
    await expectPageClean(page, PRESENCE_ROUTE);
    await expect(page.getByText(/^\d+\+? here now$/)).toBeVisible({ timeout: 15_000 });
  });
});

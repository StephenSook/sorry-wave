import { expect, type APIRequestContext } from "@playwright/test";

/**
 * For a test that compares the site with this checkout's committed files: the site must still
 * serve the release the run checked out. The daily Live run checks out the commit the site's
 * /status.json named when it started (.github/workflows/live.yml), and each deploy's run the
 * commit it just deployed (scripts/deploy.sh); both pass it as RELEASE_SHA. When a deploy lands
 * in between, the site's files differ from the checkout through no fault of the site, and this
 * fails saying so instead of reporting the files as wrong. Under CI a missing RELEASE_SHA fails;
 * a local run without one checks nothing.
 */
export async function expectSameRelease(request: APIRequestContext) {
  const want = process.env.RELEASE_SHA;
  if (!want) {
    expect(
      process.env.CI,
      "RELEASE_SHA is not set, so the checkout's release is unknown",
    ).toBeFalsy();
    return;
  }
  const response = await request.get("/status.json");
  expect(response.status(), "/status.json").toBe(200);
  const { sha } = (await response.json()) as { sha?: unknown };
  expect(
    sha,
    `the site changed release during this run: the run checked out ${want}, and the site now ` +
      `serves ${String(sha)}, so its files no longer match the checkout. Run the suite again.`,
  ).toBe(want);
}

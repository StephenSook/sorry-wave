import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { collect, expectClean } from "./clean";
import { expectSameRelease } from "./release";

// The crash report's content, in the daily run only (each deploy checks its URL and title in
// smoke.spec.ts, and its Georgia count in proof.spec.ts). The served report must be this
// release's committed file, byte for byte: the daily run checks out the commit the site serves
// (live.yml), so while the site still serves it (expectSameRelease) a difference is a fault of
// the site. In a browser it must show its four parts,
// draw both of its charts, and log no console error or failed request.
const REPORT = "/stats/report.html";
const SECTIONS = [
  "Which way were people going?",
  "Crashes per year",
  "Do the counts match?",
  "How this was made",
];

test(
  "/stats serves this release's crash report whole, and it draws",
  { tag: "@daily" },
  async ({ page, request }) => {
    await expectSameRelease(request);
    const committed = readFileSync(new URL(`../public${REPORT}`, import.meta.url));
    const response = await request.get(REPORT);
    expect(response.status()).toBe(200);
    const served = await response.body();
    expect(served.length, "served report size in bytes").toBe(committed.length);
    expect(served.equals(committed), "served report equals public/stats/report.html").toBe(true);

    const problems = collect(page);
    await page.goto("/stats");
    await expect(page).toHaveURL(/\/stats\/report\.html$/);
    for (const name of SECTIONS) {
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    }
    const charts = page.locator("img");
    await expect(charts).toHaveCount(2);
    for (const chart of await charts.all()) {
      await chart.scrollIntoViewIfNeeded();
      // A chart that failed to decode has no width.
      expect(
        await chart.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)),
      ).toBeGreaterThan(0);
    }
    await expectClean(page, problems);
  },
);

import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { collect, expectClean } from "./clean";
import { expectSameRelease } from "./release";

// Read, not imported: Playwright loads specs as native ES modules, which refuse a JSON import
// without an import attribute.
const ga = JSON.parse(
  readFileSync(
    new URL("../data/snapshots/ga-chastain-frey/manifest.json", import.meta.url),
    "utf8",
  ),
) as {
  radius_m: number;
  row_count: number;
  window_start: string;
  window_end: string;
  sha256: string;
  retrieved_at: string;
};

// The one /proof load per deploy, so it also checks the page is clean (console.spec.ts loads
// /proof again only in the daily run).
test("the deployed proof and counts agree with the seeded Georgia manifest", async ({
  page,
  request,
  baseURL,
}) => {
  await expectSameRelease(request);
  const problems = collect(page);
  const slug = "ga-chastain-frey";
  const path = `/api/corners/${slug}/counts`;
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    radius_m: ga.radius_m,
    records: ga.row_count,
    window_start: ga.window_start,
    window_end: ga.window_end,
    snapshot_sha256: ga.sha256,
    // Georgia is never refreshed, so its count is on file as of the bake's retrieval.
    as_of: ga.retrieved_at,
  });
  await page.goto("/proof");
  await expect(page.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  const corner = page.getByTestId(`proof-${slug}`);
  for (const value of [
    String(ga.row_count),
    `${ga.radius_m} m`,
    ga.window_start,
    ga.window_end,
    ga.sha256,
  ]) {
    await expect(corner).toContainText(value);
  }
  await expect(page.getByText(KERNEL_SHA256)).toBeVisible();
  // The scorecard at the top repeats the verdict; this is the section that shows its working.
  const parity = page.locator("section", { has: page.locator("#proof-parity") });
  await expect(parity.getByText("Counts match", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "At a glance" })).toContainText("Counts match");
  await expect(page.getByRole("table", { name: "What is real" })).toContainText("WorkOS clerk");
  await expect(page.getByText(`curl ${new URL(path, baseURL)}`)).toBeVisible();
  // The crash report link points at a real report, not the app shell.
  const report = page.getByRole("link", { name: "The crash report" });
  await expect(report).toHaveAttribute("href", "/stats/report.html");
  const served = await request.get("/stats/report.html");
  expect(served.status()).toBe(200);
  const body = await served.text();
  expect(body).toContain("<title>Crash records by movement | Sorry Wave</title>");
  expect(body).toContain(`>${ga.row_count}<`);
  await expectClean(page, problems);
});

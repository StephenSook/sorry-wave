import { expect, test } from "@playwright/test";
import ga from "../data/snapshots/ga-chastain-frey/manifest.json";
import { KERNEL_SHA256 } from "../src/kernel/artifact";

test("the deployed proof and counts agree with the seeded Georgia manifest", async ({
  page,
  request,
  baseURL,
}) => {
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
  await expect(page.getByText("Counts match")).toBeVisible();
  await expect(page.getByRole("table", { name: "What is real" })).toContainText("WorkOS clerk");
  await expect(page.getByText(`curl ${new URL(path, baseURL)}`)).toBeVisible();
});

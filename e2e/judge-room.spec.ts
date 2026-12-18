import { expect, test } from "@playwright/test";

test("a judge returns from Proof to the same judge corner", async ({ page }) => {
  const corner = "/c/chi-halsted-roosevelt";
  await page.goto(corner + "?judge");
  const notice = page.getByText(/^Judge room\./);
  await expect(notice).toBeVisible();
  await page.getByRole("link", { name: "Proof" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  await expect(page).toHaveURL("/proof?judge");
  await page.getByTestId("corner-label").getByRole("link").click();
  await expect(page).toHaveURL(corner + "?judge");
  await expect(notice).toBeVisible();
  await page.goto(corner);
  await page.reload();
  await expect(notice).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Leave judge room" }).click();
  await expect(page.getByTestId("loop")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Proof" })).toHaveAttribute("href", "/proof");
});

test("the header says when a tab is in the judge room, on every page, with a way out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/c/chi-halsted-roosevelt?nointro&judge");
  await expect(page.getByText(/^Judge room\./)).toBeVisible();
  // A typed address carries no ?judge, and the tab is still in the judge room.
  await page.goto("/c/nyc-atlantic-flatbush?nointro");
  const marker = page.getByRole("banner").getByRole("button", { name: "Leave judge room" });
  await expect(marker).toBeVisible();
  await expect(marker).toContainText(/judge/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto("/proof");
  await expect(marker).toBeVisible();
  await marker.click();
  await expect(marker).toHaveCount(0);
  await expect(page.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
  await page.goto("/c/nyc-atlantic-flatbush?nointro");
  await expect(page.getByTestId("loop")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  await expect(page.getByText(/^Judge room\./)).toHaveCount(0);
  await expect(marker).toHaveCount(0);
});

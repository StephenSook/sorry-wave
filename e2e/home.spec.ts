import { expect, test } from "@playwright/test";
import { CONVEX_SITE_URL } from "./urls";

test("home page shows the live health status from the local Convex backend", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
  const status = page.getByTestId("backend-status");
  await expect(status).toHaveAttribute("data-state", "ok");
  await expect(status).toHaveText("Backend: ok");
});

test("HTTP action answers at /api/health", async ({ request }) => {
  const response = await request.get(`${CONVEX_SITE_URL}/api/health`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

import { expect, test } from "@playwright/test";

// Smoke test for the deployed site. Run with `npm run e2e:live` after every deploy.
test("live home page shows the backend as ok", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
  const status = page.getByTestId("backend-status");
  await expect(status).toHaveAttribute("data-state", "ok");
});

test("live health route answers ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test("live site serves the app for a deep link", async ({ page }) => {
  const response = await page.goto("/corner/not-a-real-corner");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
});

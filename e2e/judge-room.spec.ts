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
  await page.getByRole("button", { name: "Leave judge room" }).click();
  await expect(page.getByTestId("loop")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Proof" })).toHaveAttribute("href", "/proof");
});

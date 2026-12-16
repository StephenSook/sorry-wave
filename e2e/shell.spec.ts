import { expect, test } from "@playwright/test";

test("a corner opens from the home page without a page load", async ({ page }) => {
  await page.goto("/");
  let loads = 0;
  page.on("load", () => loads++);
  await page.getByRole("link", { name: "Halsted St x Roosevelt Rd" }).click();
  await expect(page).toHaveURL(/\/c\/chi-halsted-roosevelt$/);
  await expect(page.getByTestId("corner-label")).toHaveText(
    "That corner: Halsted St x Roosevelt Rd",
  );
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Sorry Wave" })).toBeVisible();
  expect(loads).toBe(0);
});

test("an unknown corner shows the 404 page", async ({ page }) => {
  await page.goto("/c/not-a-real-corner");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.getByTestId("corner-label")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to start" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sorry Wave" })).toBeVisible();
});

test("each page names itself in the browser title", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Sorry Wave");
  await page.getByRole("link", { name: "Halsted St x Roosevelt Rd" }).click();
  await expect(page).toHaveTitle("Halsted St x Roosevelt Rd | Sorry Wave");
  await page.getByRole("link", { name: "Proof" }).click();
  await expect(page).toHaveTitle("Proof | Sorry Wave");
  await page.goBack();
  await expect(page).toHaveTitle("Halsted St x Roosevelt Rd | Sorry Wave");
  await page.goBack();
  await expect(page).toHaveTitle("Sorry Wave");

  await page.goto("/c/nyc-atlantic-flatbush/stories");
  await expect(page).toHaveTitle("Stories: Atlantic Ave x Flatbush Ave | Sorry Wave");
  await page.goto("/about");
  await expect(page).toHaveTitle("About | Sorry Wave");
  await page.goto("/c/not-a-real-corner");
  await expect(page).toHaveTitle("Page not found | Sorry Wave");
});

test("a deep link to the judges section lands on it", async ({ page }) => {
  await page.goto("/about#judges");
  await expect(page.getByRole("heading", { level: 2, name: "For judges" })).toBeInViewport();
});

test("sound is off at first, and the choice survives a reload", async ({ page }) => {
  await page.goto("/");
  const sound = page.getByRole("button", { name: "Sound" });
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "Sound" })).toHaveAttribute("aria-pressed", "true");
});

test("motion starts from the system setting, and the reader can override it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const motion = page.getByRole("button", { name: "Reduce motion" });
  await expect(motion).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await motion.click();
  await expect(motion).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
});

test("the keyboard reaches the skip link first, and the focus ring is the accent", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Tab");
  const home = page.getByRole("link", { name: "Sorry Wave, home" });
  await expect(home).toBeFocused();
  await expect(home).toHaveCSS("outline-color", "rgb(255, 210, 31)");
  await expect(home).toHaveCSS("outline-width", "2px");
});

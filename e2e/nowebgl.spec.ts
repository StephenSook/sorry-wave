import { expect, test } from "@playwright/test";

// The corner page has no WebGL in it: the roads are SVG and the records a 2D canvas. This
// browser starts with WebGL turned off and the drawing must still be whole.
test.use({ launchOptions: { args: ["--disable-webgl", "--disable-3d-apis"] } });

test("with WebGL off the corner still draws and its records still show", async ({ page }) => {
  await page.goto("/c/nyc-atlantic-flatbush?nointro");
  expect(
    await page.evaluate(() => document.createElement("canvas").getContext("webgl") === null),
  ).toBe(true);
  await expect(page.getByTestId("record-layer")).not.toHaveAttribute("data-records", "0");
  expect(await page.locator("[data-road]").count()).toBeGreaterThan(1);
  await expect(page.getByTestId("credits").getByText(/NYC Open Data/)).toBeVisible();
});

import { expect, test } from "@playwright/test";

// Fresh public tabs. Georgia uses the seed's test data.
for (const [slug, source] of [
  ["chi-halsted-roosevelt", /^Crash data: City of Chicago/],
  [
    "ga-chastain-frey",
    /^Source: Georgia DOT Crash Data Dashboard, downloaded \d{4}-\d{2}-\d{2}\. Locations are approximate\.$/,
  ],
] as const) {
  for (const size of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    test(`${slug} at ${size.width}x${size.height} fits the drawing, credit and Tell without scrolling`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto(`/c/${slug}?nointro`);
      const drawing = page.getByTestId("stage");
      const credit = drawing.getByTestId("credits").getByText(source);
      const tell = page.getByRole("button", { name: "Tell what happened" });
      await expect(drawing.locator('[data-layer="roads"]')).toBeVisible();
      await expect(credit).toBeVisible();
      await expect(page.getByTestId("count-line")).toContainText("on file");
      await expect(tell).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(drawing).toBeInViewport({ ratio: 1 });
      await expect(credit).toBeInViewport({ ratio: 1 });
      await expect(tell).toBeInViewport({ ratio: 1 });
    });
  }
}

import { expect, test, type Page } from "@playwright/test";

// On a phone the header is one row: the way home, the site links and the two switches. The
// "That corner" line goes only where the page's own heading already names that corner.

/** The visible links and buttons in the header, each with its box. */
async function headerControls(page: Page) {
  const found: { name: string; box: { x: number; y: number; width: number; height: number } }[] =
    [];
  for (const el of await page.locator("header :is(a, button)").all()) {
    const box = await el.boundingBox();
    if (!box || !(await el.isVisible())) continue;
    // The accessible name: aria-label, or the text left once aria-hidden parts are dropped.
    const name = await el.evaluate((node) => {
      const label = node.getAttribute("aria-label");
      if (label) return label;
      const copy = node.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden='true']").forEach((hidden) => hidden.remove());
      return (copy.textContent ?? "").trim();
    });
    found.push({ name, box });
  }
  return found;
}

async function ready(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate("document.fonts.ready.then(() => true)");
}

for (const path of ["/", "/c/chi-halsted-roosevelt", "/c/ga-chastain-frey"]) {
  test(`at 390 px the header at ${path} is one row of 44 px controls`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, path);
    const header = (await page.getByRole("banner").boundingBox())!;
    // One 56 px row and its bottom border.
    expect(header.height).toBeLessThanOrEqual(58);
    const controls = await headerControls(page);
    expect(controls.map((c) => c.name)).toEqual([
      "Sorry Wave, home",
      "Proof",
      "About",
      "Motion",
      "Sound",
    ]);
    for (const { name, box } of controls) {
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
      expect(box.y, name).toBeGreaterThanOrEqual(header.y);
      expect(box.y + box.height, name).toBeLessThanOrEqual(header.y + header.height);
    }
    // "Sorry Wave" on one line.
    const word = page.getByRole("link", { name: "Sorry Wave, home" }).getByText("Sorry Wave");
    expect((await word.boundingBox())!.height).toBeLessThan(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    // On a corner page the heading right below says the corner, so the header does not.
    if (path !== "/") await expect(page.getByTestId("corner-label")).toBeHidden();
  });
}

test("at 390 px the stories page names its corner below the header, with a way back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/c/chi-halsted-roosevelt/stories");
  await expect(page.getByTestId("corner-label")).toBeHidden();
  const main = page.getByRole("main");
  await expect(main).toContainText("Halsted St x and Roosevelt Rd");
  await expect(
    main.getByRole("navigation", { name: "This corner" }).getByRole("link").first(),
  ).toHaveAttribute("href", "/c/chi-halsted-roosevelt");
});

test("at 390 px a judge on Proof still has the way back to the corner in the header", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/c/chi-halsted-roosevelt?judge");
  await page.getByRole("banner").getByRole("link", { name: "Proof", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  const back = page.getByTestId("corner-label").getByRole("link");
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", "/c/chi-halsted-roosevelt?judge");
  for (const { name, box } of await headerControls(page)) {
    expect(box.height, name).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("at 320 px the header fits the screen with 44 px controls", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/c/nyc-atlantic-flatbush"]) {
    await ready(page, path);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(320);
    for (const { name, box } of await headerControls(page)) {
      expect(box.height, `${path} ${name}`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${path} ${name}`).toBeGreaterThanOrEqual(44);
    }
  }
});

test("from 768 px the corner page header names the corner again", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await ready(page, "/c/chi-halsted-roosevelt");
  await expect(page.getByTestId("corner-label")).toBeVisible();
});

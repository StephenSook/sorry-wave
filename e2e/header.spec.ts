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

test("at 390 px a room keeps the header's way back to its corner", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/c/nyc-atlantic-flatbush/r/room-1");
  const back = page.getByTestId("corner-label").getByRole("link");
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", "/c/nyc-atlantic-flatbush");
});

// Near the width where the row wraps, the way home and Proof sit closest. No two targets overlap.
test("no two header controls overlap at any phone width", async ({ page }) => {
  for (const width of [320, 360, 370, 375, 380, 385, 390, 414, 430, 640, 767]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/", "/c/chi-halsted-roosevelt"]) {
      await ready(page, path);
      const controls = await headerControls(page);
      expect(controls.length, `${width} ${path}`).toBeGreaterThanOrEqual(5);
      for (const [i, a] of controls.entries())
        for (const b of controls.slice(i + 1)) {
          const apart =
            a.box.x + a.box.width <= b.box.x + 0.5 ||
            b.box.x + b.box.width <= a.box.x + 0.5 ||
            a.box.y + a.box.height <= b.box.y + 0.5 ||
            b.box.y + b.box.height <= a.box.y + 0.5;
          expect(apart, `${width} ${path}: ${a.name} and ${b.name}`).toBe(true);
        }
    }
  }
});

// A reader who sets a bigger default font in the browser still gets no sideways scroll from the
// header. The home page is left out: its corner list is wider than 320 px at this font size on main
// too, which is a page fix of its own.
test("at 320 px with a 20 px browser font the header fits on every kind of page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "20px";
    });
  });
  await ready(page, "/c/chi-halsted-roosevelt?judge");
  for (const path of [
    "/c/chi-halsted-roosevelt",
    "/c/chi-halsted-roosevelt/stories",
    "/proof",
    "/about",
  ]) {
    await ready(page, path);
    expect(await page.evaluate(() => document.documentElement.style.fontSize), path).toBe("20px");
    if (path === "/proof") await expect(page.getByTestId("corner-label")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(320);
  }
});

test("from 768 px the corner page header names the corner again", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await ready(page, "/c/chi-halsted-roosevelt");
  await expect(page.getByTestId("corner-label")).toBeVisible();
});

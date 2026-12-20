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

/**
 * The page's width, and what reaches past `limit`, so a failure names what is too wide: the
 * innermost boxes past it (their parents only widen around them) and any text that spills out of
 * its own box, such as one word wider than its column. Anything inside a box that scrolls or
 * clips on its own is left out: it cannot widen the page.
 */
async function pageWidth(page: Page, limit: number) {
  return page.evaluate((limit) => {
    const contained = (node: Node) => {
      for (let up = node.parentElement; up && up !== document.body; up = up.parentElement)
        if (getComputedStyle(up).overflowX !== "visible") return true;
      return false;
    };
    const counts = (el: Element) => el.getBoundingClientRect().right > limit && !contained(el);
    const wide = new Map<Element, number>();
    for (const el of document.body.querySelectorAll("*"))
      if (counts(el) && ![...el.children].some(counts))
        wide.set(el, el.getBoundingClientRect().right);
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const right = range.getBoundingClientRect().right;
      if (right > limit && node.parentElement && !contained(node))
        wide.set(node.parentElement, Math.max(right, wide.get(node.parentElement) ?? 0));
    }
    return {
      width: document.documentElement.scrollWidth,
      wide: [...wide].slice(0, 12).map(([el, right]) => {
        const id = el.getAttribute("data-testid");
        const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
        const what = id ? `[data-testid=${id}]` : cls ? `.${cls}` : "";
        const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
        return `${el.tagName.toLowerCase()}${what} "${text}" right ${right.toFixed(1)}`;
      }),
    };
  }, limit);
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

/** A 320 px phone whose reader set a 20 px default font in the browser. */
async function bigFont(page: Page) {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "20px";
    });
  });
}

// A reader who sets a bigger default font in the browser still gets no sideways scroll, from the
// header or the page. The home page's corner list puts each region tag on its own line when the
// list is too narrow for the tag, the name and the arrow side by side.
test("at 320 px with a 20 px browser font the header fits on every kind of page", async ({
  page,
}) => {
  await bigFont(page);
  await ready(page, "/c/chi-halsted-roosevelt?judge");
  for (const path of [
    "/",
    "/c/chi-halsted-roosevelt",
    "/c/chi-halsted-roosevelt/stories",
    "/proof",
    "/about",
    "/privacy",
    "/support",
  ]) {
    await ready(page, path);
    expect(await page.evaluate(() => document.documentElement.style.fontSize), path).toBe("20px");
    if (path === "/proof") await expect(page.getByTestId("corner-label")).toBeVisible();
    if (path === "/privacy") await expect(page.getByText("There are no accounts")).toBeVisible();
    if (path === "/support") await expect(page.getByText("Issues are public")).toBeVisible();
    const { width, wide } = await pageWidth(page, 320);
    expect(
      width,
      `${path} is wider than 320 px because of:\n${wide.join("\n")}`,
    ).toBeLessThanOrEqual(320);
  }
});

// The figures at the top of /proof change with the data. The save time reads "Not measured yet"
// until a save has been timed, which other tests may or may not have done by then. So every
// figure is held at each such text in turn, the longest included, and the page must still fit.
test("at 320 px with a 20 px browser font the /proof figures fit at their longest", async ({
  page,
}) => {
  await bigFont(page);
  await ready(page, "/proof");
  const glance = page.getByRole("list", { name: "At a glance" });
  await expect(glance).toContainText("save answered");
  await expect(glance).not.toContainText("Loading");
  const figures = glance.locator("strong");
  expect(await figures.count()).toBeGreaterThanOrEqual(4);
  for (const text of ["Not measured yet", "1234.6 s"]) {
    await figures.evaluateAll((all, text) => all.forEach((el) => (el.textContent = text)), text);
    const { width, wide } = await pageWidth(page, 320);
    expect(
      width,
      `with every figure reading "${text}", /proof is wider than 320 px because of:\n${wide.join("\n")}`,
    ).toBeLessThanOrEqual(320);
  }
});

test("from 768 px the corner page header names the corner again", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await ready(page, "/c/chi-halsted-roosevelt");
  await expect(page.getByTestId("corner-label")).toBeVisible();
});

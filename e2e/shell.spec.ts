import { expect, test, type Page } from "@playwright/test";

test("a corner opens from the home page without a page load", async ({ page }) => {
  await page.goto("/");
  let loads = 0;
  page.on("load", () => loads++);
  await page.getByRole("link", { name: "Halsted St and Roosevelt Rd" }).click();
  await expect(page).toHaveURL(/\/c\/chi-halsted-roosevelt$/);
  await expect(page.getByTestId("corner-label")).toHaveText(
    "That corner: Halsted St x and Roosevelt Rd",
  );
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Sorry Wave" })).toBeVisible();
  expect(loads).toBe(0);
});

test("/stats opens the crash report instead of the 404 page", async ({ page }) => {
  for (const path of ["/stats", "/stats/"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/stats\/report\.html$/);
    await expect(page).toHaveTitle("Crash records by movement | Sorry Wave");
  }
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
  await page.getByRole("link", { name: "Halsted St and Roosevelt Rd" }).click();
  await expect(page).toHaveTitle("Halsted St and Roosevelt Rd | Sorry Wave");
  await page.getByRole("link", { name: "Proof", exact: true }).click();
  await expect(page).toHaveTitle("Proof | Sorry Wave");
  await page.goBack();
  await expect(page).toHaveTitle("Halsted St and Roosevelt Rd | Sorry Wave");
  await page.goBack();
  await expect(page).toHaveTitle("Sorry Wave");

  await page.goto("/c/nyc-atlantic-flatbush/stories");
  await expect(page).toHaveTitle("Stories: Atlantic Ave and Flatbush Ave | Sorry Wave");
  await page.goto("/about");
  await expect(page).toHaveTitle("About | Sorry Wave");
  await page.getByRole("link", { name: "Read the privacy page" }).click();
  await expect(page).toHaveTitle("Privacy | Sorry Wave");
  await page.getByRole("link", { name: "Get support" }).click();
  await expect(page).toHaveTitle("Support | Sorry Wave");
  await expect(page.getByRole("link", { name: "Open an issue" })).toBeVisible();
  await page.goto("/c/not-a-real-corner");
  await expect(page).toHaveTitle("Page not found | Sorry Wave");
});

// A screen short enough that the judges section starts below the fold.
test.describe("on a short screen", () => {
  test.use({ viewport: { width: 390, height: 400 } });

  const scrollY = (page: Page) => page.evaluate<number>("window.scrollY");

  /** Where the page must be scrolled for the judges section to sit at its anchor position. */
  const judgesAnchorY = (page: Page) =>
    page.evaluate<number>(`(() => {
      const section = document.getElementById("judges");
      const top = section.getBoundingClientRect().top + window.scrollY;
      const margin = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
      // The root's scroll padding moves the anchor down too, on top of the section's margin.
      const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const furthest = document.documentElement.scrollHeight - window.innerHeight;
      return Math.min(top - margin - padding, furthest);
    })()`);

  test("a deep link to the judges section lands on it", async ({ page }) => {
    await page.goto("/about#judges");
    const heading = page.getByRole("heading", { level: 2, name: "For judges" });
    await expect(heading).toBeInViewport();
    const landedAt = await scrollY(page);
    expect(landedAt).toBeGreaterThan(0);
    expect(Math.abs(landedAt - (await judgesAnchorY(page)))).toBeLessThanOrEqual(1);

    // The section starts below the fold, so the page had to scroll to show it.
    await page.evaluate("window.scrollTo(0, 0)");
    await expect(heading).not.toBeInViewport();
  });

  // These pages load as their own chunk, after the address has already asked for the section.
  test("a deep link to a privacy section lands on it, however late the page loads", async ({
    page,
  }) => {
    await page.route(/PrivacyPage/, async (route) => {
      await new Promise((done) => setTimeout(done, 1000));
      await route.continue();
    });
    for (const [id, title] of [
      ["take-back", "Take it back"],
      ["voice", "Your voice"],
    ] as const) {
      await page.goto("/");
      await page.goto(`/privacy#${id}`);
      await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: title })).toBeInViewport();
      expect(await scrollY(page)).toBeGreaterThan(0);
    }
  });

  test("the judges link on the home page opens the section, scrolled to and focused", async ({
    page,
  }) => {
    await page.goto("/");
    let loads = 0;
    page.on("load", () => loads++);
    const link = page.getByRole("link", { name: "For judges" });
    await link.scrollIntoViewIfNeeded();
    const leftHomeAt = await scrollY(page);
    await link.click();

    await expect(page).toHaveURL(/\/about#judges$/);
    await expect(page.locator("#judges")).toBeFocused();
    await expect(page.getByRole("heading", { level: 2, name: "For judges" })).toBeInViewport();
    const landedAt = await scrollY(page);
    expect(landedAt).toBeGreaterThan(0);
    expect(Math.abs(landedAt - (await judgesAnchorY(page)))).toBeLessThanOrEqual(1);
    // If these two were equal, a page that never scrolled would pass the line above.
    expect(landedAt).not.toBe(leftHomeAt);
    expect(loads).toBe(0);
  });

  test("Back and Forward restore the scroll position and the focused control", async ({ page }) => {
    await page.goto("/");
    const link = page.getByRole("link", { name: "For judges" });
    await link.scrollIntoViewIfNeeded();
    const homeY = await scrollY(page);
    expect(homeY).toBeGreaterThan(0);
    await link.click();
    await expect(page.locator("#judges")).toBeFocused();

    // Read on from the anchor to a place of the reader's own. If Forward only
    // went to the anchor again, it would not come back here.
    const anchorY = await scrollY(page);
    expect(Math.abs(anchorY - (await judgesAnchorY(page)))).toBeLessThanOrEqual(1);
    await page.mouse.move(195, 200);
    await page.mouse.wheel(0, -160);
    const aboutY = anchorY - 160;
    await expect.poll(() => scrollY(page)).toBe(aboutY);
    expect(aboutY).toBeGreaterThan(0);
    expect(aboutY).not.toBe(homeY);
    await expect(page.locator("#judges")).toBeInViewport();

    // Back: the home page is where the reader left it, with focus on the link
    // they used. That link is on screen, and the heading above it is not.
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(link).toBeFocused();
    await expect.poll(() => scrollY(page)).toBe(homeY);
    await expect(link).toBeInViewport();
    await expect(page.getByRole("heading", { level: 1, name: "Sorry Wave" })).not.toBeInViewport();

    // Forward: the about page is where the reader left it, which is not the
    // anchor, with focus on the section they were reading.
    await page.goForward();
    await expect(page).toHaveURL(/\/about#judges$/);
    await expect(page.locator("#judges")).toBeFocused();
    await expect.poll(() => scrollY(page)).toBe(aboutY);
    expect(await scrollY(page)).not.toBe(anchorY);

    // A header link is never drawn again, and Back returns to it as well.
    await page.getByRole("link", { name: "Proof", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Proof" })).toBeFocused();
    await page.goBack();
    await expect(page.getByRole("link", { name: "Proof", exact: true })).toBeFocused();
  });

  test("Forward does not put focus on a heading the reader had scrolled away from", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "About" }).click();
    const heading = page.getByRole("heading", { level: 1, name: "About" });
    await expect(heading).toBeFocused();

    // Scroll with the wheel: the page moves and focus stays on the heading.
    await page.mouse.move(195, 200);
    await page.mouse.wheel(0, 250);
    await expect.poll(() => scrollY(page)).toBe(250);
    await expect(heading).toBeFocused();
    await expect(heading).not.toBeInViewport();

    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Sorry Wave" })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/about$/);
    await expect.poll(() => scrollY(page)).toBe(250);

    // The heading is above the window, so it must not take focus. Focus goes
    // to the main region, which is on screen, and the page stays where it is.
    await expect(heading).not.toBeInViewport();
    await expect(heading).not.toBeFocused();
    await expect(page.getByRole("main")).toBeFocused();
    expect(await scrollY(page)).toBe(250);
  });
});

test("sound is off at first, and the choice survives a reload", async ({ page }) => {
  await page.goto("/");
  const sound = page.getByRole("button", { name: "Sound", exact: true });
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "Sound", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("motion starts from the system setting, and the reader can override it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  // Named by the word it shows, pressed when motion is full (like the sound toggle).
  const motion = page.getByRole("button", { name: "Motion", exact: true });
  await expect(motion).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await motion.click();
  await expect(motion).toHaveAttribute("aria-pressed", "true");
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

// Below 768 px the corner page names its corner itself, so the header shows the corner only away
// from it: on Proof, for a judge who came from that corner.
for (const size of [
  { width: 1440, height: 900 },
  { width: 768, height: 900 },
  { width: 640, height: 844 },
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  test(`the header corner link is a 44 px target at ${size.width} px wide`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const corner of ["ga-chastain-frey", "nyc-atlantic-flatbush", "chi-halsted-roosevelt"]) {
      if (size.width >= 768) await page.goto(`/c/${corner}`);
      else {
        await page.goto(`/c/${corner}?judge`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.goto("/proof");
      }
      await page.evaluate("document.fonts.ready.then(() => true)");
      const mine = await page.getByTestId("corner-label").getByRole("link").boundingBox();
      expect(mine, corner).not.toBeNull();
      expect(mine!.height, corner).toBeGreaterThanOrEqual(44);

      // The bigger target must not lie over another control in the header.
      const others = page.locator('header :is(a, button):not([data-testid="corner-label"] a)');
      expect(await others.count(), corner).toBeGreaterThanOrEqual(5);
      const overlaps: string[] = [];
      for (const other of await others.all()) {
        const theirs = await other.boundingBox();
        if (!theirs) continue;
        const apart =
          mine!.x + mine!.width <= theirs.x ||
          theirs.x + theirs.width <= mine!.x ||
          mine!.y + mine!.height <= theirs.y ||
          theirs.y + theirs.height <= mine!.y;
        if (!apart) overlaps.push((await other.textContent()) ?? "");
      }
      expect(overlaps, corner).toEqual([]);
    }
  });
}

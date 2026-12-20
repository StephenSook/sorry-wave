import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The pages a judge sees first, checked by axe-core against WCAG 2.2 A and AA and axe's own best
// practices, at a desktop size and a 390 x 844 phone. Any violation fails, whatever its impact.
// The last test plants a button with no name and checks this same audit catches it, so a clean
// result is not an audit that ran nothing.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Rules axe checked and passed on every page: below this, the page had not rendered. */
const MIN_PASSES = 20;

type View = { name: string; path: string; ready: (page: Page) => Promise<void> };

const heading = (name: string) => async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};

// A page in its own download shows its heading first: wait for words from the page itself too.
const text = (name: string, words: string) => async (page: Page) => {
  await heading(name)(page);
  await expect(page.getByText(words).first()).toBeVisible();
};

const corner = (slug: string) => async (page: Page) => {
  await expect(page.getByTestId("loop")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  // The count of open tabs, so its markup is part of the audit.
  await expect(page.getByText(/here now/)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(new RegExp(`/c/${slug}`));
};

const VIEWS: View[] = [
  { name: "home", path: "/", ready: heading("Sorry Wave") },
  {
    name: "home with the map open",
    path: "/",
    ready: async (page) => {
      await page.getByRole("button", { name: "Or pick a point on the map" }).click();
      await expect(page.getByTestId("nearest-map")).toBeVisible();
    },
  },
  {
    name: "Chicago corner",
    path: "/c/chi-halsted-roosevelt?nointro",
    ready: corner("chi-halsted-roosevelt"),
  },
  {
    name: "Brooklyn corner",
    path: "/c/nyc-atlantic-flatbush?nointro",
    ready: corner("nyc-atlantic-flatbush"),
  },
  {
    name: "proof",
    path: "/proof",
    // The heading shows while the page still says "Checking snapshots...". Wait for the records
    // and the Speed section, so the audit sees the whole page.
    ready: async (page) => {
      await heading("Proof")(page);
      await expect(page.getByTestId("proof-nyc-atlantic-flatbush")).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.locator("section:has(#proof-speed) [data-live]")).toBeVisible();
    },
  },
  { name: "about", path: "/about", ready: heading("About") },
  { name: "privacy", path: "/privacy", ready: text("Privacy", "There are no accounts") },
  { name: "support", path: "/support", ready: text("Support", "Issues are public") },
];

/** The violations axe finds on the page as it stands, one line each, and how many rules passed. */
async function audit(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return {
    violations: result.violations.map(
      (v) => `${v.impact ?? "?"} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
    passes: result.passes.length,
  };
}

const SIZES = [
  { label: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  {
    label: "phone",
    use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  },
] as const;

for (const size of SIZES) {
  test.describe(`axe at ${size.label} size`, () => {
    test.use(size.use);
    for (const view of VIEWS) {
      test(`${view.name} has no violations`, async ({ page }) => {
        await page.goto(view.path);
        await view.ready(page);
        const { violations, passes } = await audit(page);
        expect(violations).toEqual([]);
        expect(passes).toBeGreaterThanOrEqual(MIN_PASSES);
      });
    }
  });
}

// axe skips words hidden from the name, so it cannot see a toggle that shows only its state word.
// A voice-control user says the words they see: the label word shows at every width, and on a
// phone it is the only word that shows.
for (const width of [1440, 768, 390, 320]) {
  test(`at ${width} px the header toggles show the word that is their name`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await heading("Sorry Wave")(page);
    for (const name of ["Sound", "Motion"]) {
      const button = page.getByRole("button", { name, exact: true });
      const word = button.getByText(name, { exact: true });
      // A screen-reader-only word is 1 px wide; a shown word is many.
      await expect
        .poll(() => word.evaluate((el) => el.getBoundingClientRect().width))
        .toBeGreaterThan(20);
      const shown = await button.evaluate((el) =>
        [...el.querySelectorAll("span")]
          .filter((s) => s.getBoundingClientRect().width > 1)
          .map((s) => s.textContent),
      );
      expect(shown).toEqual(width >= 768 ? [name, expect.any(String)] : [name]);
    }
  });
}

test("the audit catches a planted button with no name", async ({ page }) => {
  await page.goto("/");
  await heading("Sorry Wave")(page);
  await page.evaluate(() => {
    const planted = document.createElement("button");
    planted.dataset.planted = "true";
    document.querySelector("main")?.append(planted);
  });
  const { violations } = await audit(page);
  expect(violations).toEqual([expect.stringMatching(/^critical button-name: .*data-planted/)]);
});

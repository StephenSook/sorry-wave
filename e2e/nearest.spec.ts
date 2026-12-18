import { expect, test, type Page } from "@playwright/test";
import { CORNER_CENTRES } from "../convex/places";
import { project } from "../src/map/projection";
import { MAP } from "../src/map/usStates";

// The home page's map against the real local backend: a picked point answers with the nearest
// corner from the Geospatial index (filled by `npm run seed`), and a corner page counts the
// tabs that have it open. Other specs open corner pages at the same time, so the count is
// checked as "at least one", not an exact number; the exact rises and drops are unit tests
// (convex/presence.test.ts).

async function openMap(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Or pick a point on the map" }).click();
  const map = page.getByTestId("nearest-map");
  await expect(map).toBeVisible();
  return map;
}

/** Clicks the map where a point is drawn. */
async function pick(page: Page, latitude: number, longitude: number) {
  const map = page.getByTestId("nearest-map");
  const box = await map.boundingBox();
  if (!box) throw new Error("the map has no box");
  const { x, y } = project({ latitude, longitude });
  await map.click({
    position: { x: (x / MAP.width) * box.width, y: (y / MAP.height) * box.height },
  });
}

test("a point picked near Chicago answers with Halsted St x Roosevelt Rd, and links to it", async ({
  page,
}) => {
  await openMap(page);
  const chicago = CORNER_CENTRES["chi-halsted-roosevelt"];
  await pick(page, chicago.latitude, chicago.longitude);
  // The map's own answer, not the corner list on the same page.
  const answer = page.locator("p[aria-live]").filter({ hasText: "Nearest:" });
  const link = answer.getByRole("link", { name: "Halsted St and Roosevelt Rd" });
  await expect(page.getByText(/Nearest:/)).toBeVisible();
  await expect(page.getByText(/ away\./)).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/c\/chi-halsted-roosevelt/);
});

test("a point far from every corner says so plainly", async ({ page }) => {
  await openMap(page);
  // Denver: the nearest corner is about 1,476 km away.
  await pick(page, 39.7392, -104.9903);
  await expect(page.getByText("No corner within 50 km of that point.")).toBeVisible();
});

test("the arrow keys and Enter pick a point too", async ({ page }) => {
  await openMap(page);
  const group = page.getByRole("group", { name: /Arrow keys move the pin/ });
  await group.focus();
  await page.keyboard.press("Enter");
  // The middle of the drawing is near the Kansas and Oklahoma line, far from every corner.
  await expect(page.getByText("No corner within 50 km of that point.")).toBeVisible();
});

test("a corner page says how many have it open, as a count only", async ({ page }) => {
  await page.goto("/c/nyc-atlantic-flatbush");
  const line = page.getByText(/^\d+\+? here now$/);
  await expect(line).toBeVisible({ timeout: 15_000 });
  const n = Number((await line.textContent())?.match(/^\d+/)?.[0]);
  expect(n).toBeGreaterThanOrEqual(1);
});

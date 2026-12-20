import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { movementFieldsOf } from "../src/kernel/movements";

// The years view of the Chicago corner, for e2e/machine.spec.ts (dev server) and
// e2e/timing.spec.ts (production build).

// Node's ESM loader needs an import attribute for JSON, so read the files instead.
const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as unknown;
export const chicago = readJson("../data/corners/chi-halsted-roosevelt.json") as {
  slug: string;
  center_name: string;
  radius_m: number;
  [key: string]: unknown;
};
const manifest = readJson("../data/snapshots/chi-halsted-roosevelt/manifest.json") as {
  window_start: string;
  window_end: string;
};
export const rows = readJson("../data/snapshots/chi-halsted-roosevelt/records.json") as {
  date: string;
  vehicles: Parameters<typeof movementFieldsOf>[0];
  x: number;
  y: number;
  pedBike: boolean;
  collisionType: string;
}[];
// The server sends each record's local calendar day at the corner, never a time.
const chicagoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });

// On the dev server, open() supplies the public Chicago snapshot at the query hook boundary,
// with test ids, so these tests never depend on what the backend holds. No account or crash
// is written to Convex. On a production build the hook is bundled, the route matches nothing,
// and the backend seeded by e2e/seed.setup.ts serves the same snapshot.
export const history = {
  pile: {
    corner: {
      ...chicago,
      title: chicago.center_name,
      sourceKind: "arrows",
      windowStart: manifest.window_start,
      windowEnd: manifest.window_end,
      radiusM: chicago.radius_m,
      attribution: [],
    },
    records: rows.map(({ date, vehicles, x, y, pedBike, collisionType }, i) => ({
      vehicles,
      x,
      y,
      pedBike,
      collisionType,
      _id: "test-" + i,
      date: chicagoDay.format(new Date(date)),
      ...movementFieldsOf(vehicles),
    })),
  },
  live: { neighboursPublic: 0, recordsTotal: rows.length, byMovement: {} },
};
export const path = "/c/" + chicago.slug;
// The 2D record layer is also a canvas with role img, so pick the time view by its name.
export const canvas = (page: Page) => page.getByRole("img", { name: /Higher marks are later/ });
/** Serves the Chicago snapshot to the years view on the dev server (see `history`). */
export async function stubHistory(page: Page) {
  await page.route("**/src/machine/useHistory.ts*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "const data=" + JSON.stringify(history) + "; export function useHistory(){return data}",
    }),
  );
}
/**
 * Opens the years view. `wide` presses Full width first, for checks that count pixels or drag
 * along the date rail, so they run at the size they were measured at.
 */
export async function open(page: Page, { wide = false }: { wide?: boolean } = {}) {
  await stubHistory(page);
  await page.goto(path);
  await page.getByRole("radio", { name: "Years" }).check();
  await expect(canvas(page)).toBeVisible();
  if (wide) {
    const full = page.getByRole("button", { name: "Full width" });
    const rail = page.locator("[data-rail]");
    // Read the rail once the view has fitted the frame, or the wait below passes at once.
    await settled(page);
    const narrow = (await rail.boundingBox())?.height;
    expect(narrow).toBeGreaterThan(0);
    await full.click();
    await expect(full).toHaveAttribute("aria-pressed", "true");
    // The view refits on its next resize: wait for the date rail to take the new height.
    await expect.poll(async () => (await rail.boundingBox())?.height).not.toBe(narrow);
  }
}
export async function settled(page: Page) {
  await expect(canvas(page)).toHaveAttribute("data-phase", "settled");
}

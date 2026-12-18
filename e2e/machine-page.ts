import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { movementKeyOf } from "../convex/seed";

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
  vehicles: Parameters<typeof movementKeyOf>[0];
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
      movementKey: movementKeyOf(vehicles),
    })),
  },
  live: { neighboursPublic: 0, recordsTotal: rows.length, byMovement: {} },
};
export const path = "/c/" + chicago.slug;
// The 2D record layer is also a canvas with role img, so pick the time view by its name.
export const canvas = (page: Page) => page.getByRole("img", { name: /Higher marks are later/ });
export async function open(page: Page) {
  await page.route("**/src/machine/useHistory.ts*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "const data=" + JSON.stringify(history) + "; export function useHistory(){return data}",
    }),
  );
  await page.goto(path);
  await page.getByRole("button", { name: "See the years" }).click();
  await expect(canvas(page)).toBeVisible();
}
export async function settled(page: Page) {
  await expect(canvas(page)).toHaveAttribute("data-phase", "settled");
}

import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { movementKeyOf } from "../convex/seed";

// Node's ESM loader needs an import attribute for JSON, so read the files instead.
const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as unknown;
const chicago = readJson("../data/corners/chi-halsted-roosevelt.json") as {
  slug: string;
  center_name: string;
  radius_m: number;
  [key: string]: unknown;
};
const manifest = readJson("../data/snapshots/chi-halsted-roosevelt/manifest.json") as {
  window_start: string;
  window_end: string;
};
const rows = readJson("../data/snapshots/chi-halsted-roosevelt/records.json") as {
  date: string;
  vehicles: Parameters<typeof movementKeyOf>[0];
  x: number;
  y: number;
  pedBike: boolean;
  collisionType: string;
}[];
// The server sends each record's local calendar day at the corner, never a time.
const chicagoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });

// The local CI backend starts unseeded. Supply the public Chicago snapshot at the
// query hook boundary, with test ids. No account or crash is written to Convex.
const history = {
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
const path = "/c/" + chicago.slug;
// The 2D record layer is also a canvas with role img, so pick the time view by its name.
const canvas = (page: Page) => page.getByRole("img", { name: /Higher marks are later/ });
async function open(page: Page) {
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
async function settled(page: Page) {
  await expect(canvas(page)).toHaveAttribute("data-phase", "settled");
}

test("WebGL2 off leaves corner navigation and a disabled view", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof original>
    ) {
      return args[0] === "webgl2" ? null : original.apply(this, args);
    } as typeof original;
  });
  await page.goto(path);
  await expect(page.getByRole("button", { name: /years.*unavailable/i })).toBeDisabled();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Stories", exact: true }).click();
  await expect(page).toHaveURL(/stories$/);
});

test("the entry waits for core-ready or a press and the snapshot fits", async ({ page }) => {
  const early: string[] = [];
  page.on("request", (request) => {
    if (/TimeMachine|react-three|\/three[./]/.test(request.url())) early.push(request.url());
  });
  await page.goto(path);
  await expect(page.getByRole("button", { name: "See the years" })).toBeVisible();
  if (!(await page.evaluate(() => performance.getEntriesByName("bb:core-ready", "mark").length)))
    expect(early).toEqual([]);
  expect(rows.length).toBeGreaterThan(0);
  expect(gzipSync(JSON.stringify(history.pile)).length).toBeLessThanOrEqual(120 * 1024);
});

/**
 * Counts pixels in the years view, chrome hidden: `yellow` in the story's yellow (#ffd21f, at any
 * brightness) and `ink` in bright near-white, as records drawn in ink.
 */
async function colours(page: Page): Promise<{ yellow: number; ink: number }> {
  const png = await canvas(page).screenshot({
    style: '[data-testid="date-handle"] { visibility: hidden }',
  });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let yellow = 0;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
      if (r > 60 && g > 0.6 * r && g < 0.95 * r && b < 0.45 * r) yellow++;
      else if (r > 150 && Math.max(r, g, b) - Math.min(r, g, b) < 40) ink++;
    }
    return { yellow, ink };
  }, png.toString("base64"));
}

test("records are drawn in ink, and only the ones that went the landed way turn yellow", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await settled(page);
  // As in the 2D drawing, records are drawn in ink and yellow is kept for a person's story.
  // Wait out the fade-in until the records show (about 11,000 ink pixels; the floor's own
  // labels are about 1,400), then expect no yellow before a land.
  await expect.poll(async () => (await colours(page)).ink).toBeGreaterThan(6000);
  expect((await colours(page)).yellow).toBeLessThan(20);
  const key = history.pile.records[0]!.movementKey;
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("bb:arrow-land", { detail })),
    { slug: chicago.slug, movementKey: key },
  );
  // The landed way's records turn yellow, and the others dim, so the ink is down to the labels.
  await expect.poll(async () => (await colours(page)).yellow).toBeGreaterThan(2000);
  expect((await colours(page)).ink).toBeLessThan(3000);
});

test("reduced motion shows the final view without a tilt", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await settled(page);
  expect(await page.evaluate(() => performance.getEntriesByName("machine.tilt:start"))).toEqual([]);
  await expect(canvas(page)).toHaveAccessibleName(new RegExp(rows.length + " crashes.*40 m"));
  await page.getByRole("button", { name: "Records", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuetext", /\w+ \d{4}/);
});

test("a press finishes the tilt within 100 ms", async ({ page }) => {
  await page.addInitScript(() =>
    window.addEventListener("keydown", () => performance.mark("test-skip"), {
      once: true,
      capture: true,
    }),
  );
  await open(page);
  await expect(canvas(page)).toHaveAttribute("data-phase", "tilting");
  await page.keyboard.press("Escape");
  await settled(page);
  const delay = await page.evaluate(
    () =>
      performance.getEntriesByName("machine.tilt:end")[0].startTime -
      performance.getEntriesByName("test-skip")[0].startTime,
  );
  expect(delay).toBeGreaterThanOrEqual(0);
  expect(delay).toBeLessThanOrEqual(100);
});

test("warm sweep, no long frames, bounded draws and idle renders", async ({ page }) => {
  await page.addInitScript(() => {
    const frames: number[] = [];
    Object.assign(window, { longFrames: frames });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.duration > 50) frames.push(e.startTime);
    }).observe({ type: "long-animation-frame" });
  });
  await open(page);
  await settled(page);
  const start = Number(await canvas(page).getAttribute("data-frames"));
  expect(start).toBeGreaterThan(1);
  await page.waitForTimeout(2000);
  expect(Number(await canvas(page).getAttribute("data-frames")) - start).toBeLessThanOrEqual(2);
  for (const [name, max] of [
    ["data-calls", 30],
    ["data-glyph-calls", 3],
  ] as const) {
    const n = Number(await canvas(page).getAttribute(name));
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(max);
  }
  const stats = await page.evaluate(() => {
    const time = (s: string) => performance.getEntriesByName(s)[0].startTime;
    const a = time("machine.tilt:start"),
      b = time("machine.tilt:end");
    return {
      tilt: b - a,
      sweep: time("time.sweep:end") - time("time.sweep:start"),
      warm: time("time.sweep:start") >= time("machine.warm"),
      supported: PerformanceObserver.supportedEntryTypes.includes("long-animation-frame"),
      long: (window as unknown as Window & { longFrames: number[] }).longFrames.filter(
        (t) => t >= a && t <= b,
      ),
    };
  });
  expect(stats.supported).toBe(true);
  expect(stats.warm).toBe(true);
  expect(stats.long).toEqual([]);
  expect(Math.abs(stats.tilt - 1200)).toBeLessThan(180);
  expect(Math.abs(stats.sweep - 800)).toBeLessThan(120);
});

test("drag follows the pointer and snaps to a month, then jump keeps the record in view", async ({
  page,
}) => {
  await open(page);
  await settled(page);
  const handle = page.getByTestId("date-handle");
  await handle.scrollIntoViewIfNeeded();
  const rect = (await handle.boundingBox())!;
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  // Diagnostics only: when the snap is slow, the run says what held the main thread.
  await page.evaluate(() => {
    type Drag = { upAt?: number; snappedAt?: number; loaf: unknown[] };
    const drag: Drag = { loaf: [] };
    (window as unknown as { __drag: Drag }).__drag = drag;
    if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & {
          scripts?: { sourceURL: string; sourceFunctionName: string; duration: number }[];
        })[])
          drag.loaf.push({
            start: Math.round(e.startTime),
            duration: Math.round(e.duration),
            scripts: e.scripts?.map(
              (s) =>
                `${s.sourceURL.split("/").pop()}:${s.sourceFunctionName}:${Math.round(s.duration)}`,
            ),
          });
      }).observe({ type: "long-animation-frame" });
    }
    window.addEventListener("pointerup", () => (drag.upAt = performance.now()), {
      capture: true,
      once: true,
    });
    const knob = document.querySelector('[data-testid="date-handle"]')!;
    new MutationObserver(() => {
      if (drag.snappedAt === undefined && knob.getAttribute("data-snapped") === "true")
        drag.snappedAt = performance.now();
    }).observe(knob, { attributes: true, attributeFilter: ["data-snapped"] });
  });
  await page.mouse.down();
  let previous = Infinity;
  for (const offset of [25, 50, 75]) {
    await page.mouse.move(x, y + offset);
    const current = Number(await handle.getAttribute("data-time"));
    expect(current).toBeLessThan(previous);
    previous = current;
    expect(Math.abs((await handle.boundingBox())!.y - rect.y - offset)).toBeLessThan(2);
  }
  await page.mouse.up();
  // The snap is a 160 ms tween. Time it with the page's own clock (pointerup to the first
  // data-snapped="true"), not with Playwright's polling: under load a poll's round trip
  // can land just before a snap that took 204 ms and fail a 250 ms wait. Locally the bound
  // is 250 ms; shared CI runners add scheduling noise, so there it is 400 ms, which still
  // fails a snap that never comes or one three times too slow.
  const snapBoundMs = process.env.CI ? 400 : 250;
  let upToSnapMs: number | null;
  try {
    await expect(handle).toHaveAttribute("data-snapped", "true", { timeout: 2000 });
  } finally {
    const drag = await page.evaluate(
      () =>
        (window as unknown as { __drag: { upAt?: number; snappedAt?: number; loaf: unknown[] } })
          .__drag,
    );
    upToSnapMs =
      drag.upAt !== undefined && drag.snappedAt !== undefined
        ? Math.round(drag.snappedAt - drag.upAt)
        : null;
    const description = JSON.stringify({
      upToSnapMs,
      boundMs: snapBoundMs,
      longFrames: drag.loaf,
      lidar: await canvas(page).getAttribute("data-lidar"),
    });
    test.info().annotations.push({ type: "snap", description });
    // Printed so the CI log carries it without opening the HTML report.
    console.log("drag snap", description);
  }
  expect(upToSnapMs).not.toBeNull();
  expect(upToSnapMs!).toBeLessThanOrEqual(snapBoundMs);
  expect(new Date(Number(await handle.getAttribute("data-time"))).getUTCDate()).toBe(1);
  await page.getByRole("button", { name: "Records", exact: true }).click();
  await page.getByRole("table").getByRole("button").first().click();
  await expect(handle).toHaveAttribute(
    "data-time",
    String(Date.parse(history.pile.records[0].date + "T00:00:00Z")),
  );
  await expect(canvas(page)).toHaveAttribute("data-target", /./);
  for (const v of (await canvas(page).getAttribute("data-target"))!.split(","))
    expect(Math.abs(Number(v))).toBeLessThanOrEqual(0.7);
});

test("the view fits above the table on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await settled(page);
  await page.getByRole("button", { name: "Records", exact: true }).click();
  const box = (await canvas(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual((await page.getByRole("table").boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

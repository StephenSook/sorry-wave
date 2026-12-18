import { expect, test, type Page } from "@playwright/test";
import { gzipSync } from "node:zlib";
import { canvas, chicago, history, open, path, rows, settled, stubHistory } from "./machine-page";

// The years view on the dev server: what it does. Its timing (the press, the tilt and sweep
// frames, the drag's snap) is in e2e/timing.spec.ts, on a production build.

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
  await expect(page.getByRole("radio", { name: /years.*unavailable/i })).toBeDisabled();
  await expect(page.getByRole("radio", { name: "Now" })).toBeChecked();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Stories", exact: true }).click();
  await expect(page).toHaveURL(/stories$/);
});

test("the years view loads only on a press, and the snapshot fits", async ({ page }) => {
  const early: string[] = [];
  page.on("request", (request) => {
    if (/TimeMachine|react-three|\/three[./]/.test(request.url())) early.push(request.url());
  });
  await stubHistory(page);
  await page.goto(path);
  // The switch sits on the drawing's frame, in the first screen.
  const years = page.getByTestId("stage").getByRole("radio", { name: "Years" });
  await expect(years).toBeInViewport();
  await expect(page.getByRole("radio", { name: "Now" })).toBeChecked();
  // Once the page is ready, the 3D code still waits for the press.
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:core-ready", "mark").length))
    .toBeGreaterThan(0);
  expect(early).toEqual([]);
  await years.check();
  await expect(canvas(page)).toBeVisible();
  expect(early.length).toBeGreaterThan(0);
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
  await open(page, { wide: true });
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

test("a press ends the tilt", async ({ page }) => {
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
});

test("the sweep runs after the warm-up, then draws stay bounded and idle frames stop", async ({
  page,
}) => {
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
  const warm = await page.evaluate(() => {
    const time = (s: string) => performance.getEntriesByName(s)[0]!.startTime;
    return time("time.sweep:start") >= time("machine.warm");
  });
  expect(warm).toBe(true);
});

test("drag follows the pointer and snaps to a month, then jump keeps the record in view", async ({
  page,
}) => {
  await open(page, { wide: true });
  await settled(page);
  const handle = page.getByTestId("date-handle");
  await handle.scrollIntoViewIfNeeded();
  const rect = (await handle.boundingBox())!;
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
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
  await expect(handle).toHaveAttribute("data-snapped", "true", { timeout: 2000 });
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

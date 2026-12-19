import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { VIEW_HALF_M } from "../src/corner/geometry";
import { setGeorgiaRowsPublic } from "./local-convex";
import { bigCounts, missingCounts, spotCountsAt, spotsAt } from "./spot-counts";

// The corner drawing: its two intro motions, the bb:core-ready mark, ?nointro, reduced motion,
// and the credit for the crash data on every corner.
// Georgia records come from synthetic test rows (e2e/seed.setup.ts), never real crashes.

interface Motion {
  name: string;
  startedAt: number;
  endedAt: number | null;
}

/** The plan's numbers, written out here so the test does not read them from the app. */
const DRAW_MS = 600;
const DRAW_STAGGER_MS = 60;
const DROP_MS = 200;
const expectedDrawMs = (roads: number) => DRAW_MS + (roads - 1) * DRAW_STAGGER_MS;
const expectedDropMs = (n: number) => DROP_MS + (n - 1) * Math.min(15, 900 / n);

async function motions(page: Page): Promise<Motion[]> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __corner?: { motion: Motion[] } }).__corner;
    return probe?.motion.map((m) => ({ ...m })) ?? [];
  });
}

/** Waits until both named motions have ended, and returns them. */
async function bothMotions(page: Page): Promise<[Motion, Motion]> {
  await expect
    .poll(async () => (await motions(page)).filter((m) => m.endedAt !== null).length, {
      timeout: 15_000,
    })
    .toBe(2);
  const list = await motions(page);
  const draw = list.find((m) => m.name === "corner.draw");
  const drop = list.find((m) => m.name === "records.drop");
  expect(draw, "corner.draw ran").toBeDefined();
  expect(drop, "records.drop ran").toBeDefined();
  return [draw!, drop!];
}

const lasted = (m: Motion) => (m.endedAt ?? Number.NaN) - m.startedAt;

/** How many pixels of the record canvas hold any paint, read from the canvas itself. */
async function paintedPixels(page: Page): Promise<number> {
  return page.getByTestId("record-layer").evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const g = canvas.getContext("2d");
    if (!g || canvas.width === 0) return -1;
    const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
    return painted;
  });
}

async function roadCount(page: Page): Promise<number> {
  return page.locator("[data-road]").count();
}

/** The marks the drop animates: one per spot. */
async function marksDrawn(page: Page): Promise<number> {
  return Number(await page.getByTestId("record-layer").getAttribute("data-spots"));
}

test.describe("the intro", () => {
  test("draws the corner, then drops the records, each within 15% of its planned length", async ({
    page,
  }) => {
    await page.goto("/c/chi-halsted-roosevelt");
    const [draw, drop] = await bothMotions(page);
    const roads = await roadCount(page);
    const marks = await marksDrawn(page);
    expect(roads).toBeGreaterThan(1);
    expect(marks).toBeGreaterThan(0);

    const drawMs = expectedDrawMs(roads);
    expect(Math.abs(lasted(draw) - drawMs) / drawMs).toBeLessThanOrEqual(0.15);
    const dropMs = expectedDropMs(marks);
    expect(Math.abs(lasted(drop) - dropMs) / dropMs).toBeLessThanOrEqual(0.15);

    // M2 starts once M1 is 70% done, never before.
    expect(drop.startedAt - draw.startedAt).toBeGreaterThanOrEqual(0.7 * drawMs * 0.85);
    expect(draw.startedAt).toBeLessThan(drop.startedAt);
  });

  test("marks bb:core-ready once", async ({ page }) => {
    await page.goto("/c/nyc-atlantic-flatbush");
    await bothMotions(page);
    const marks = await page.evaluate(
      () => performance.getEntriesByName("bb:core-ready", "mark").length,
    );
    expect(marks).toBe(1);
  });

  test("?nointro shows the finished drawing with no motion", async ({ page }) => {
    await page.goto("/c/chi-halsted-roosevelt?nointro");
    await expect(page.getByTestId("record-layer")).not.toHaveAttribute("data-records", "0");
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByName("bb:core-ready", "mark").length))
      .toBe(1);
    expect(await motions(page)).toEqual([]);
    // Every road is drawn in full: no dash left from a draw motion.
    const dashed = await page
      .locator("[data-road]")
      .evaluateAll((els) => els.filter((el) => el.getAttribute("style")?.includes("dash")).length);
    expect(dashed).toBe(0);
  });

  test("turning reduced motion on part way through finishes both motions at once", async ({
    page,
  }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1_000);
    await page.goto("/c/chi-halsted-roosevelt");
    await expect(page.getByTestId("record-layer")).not.toHaveAttribute("data-records", "0");
    for (let i = 0; i < 200; i++) {
      if ((await motions(page)).some((m) => m.name === "corner.draw")) break;
      await page.clock.runFor(16);
    }
    await page.clock.runFor(160);
    const before = await motions(page);
    expect(before.find((m) => m.name === "corner.draw")?.endedAt).toBeNull();

    // The page clock stays still, so only the switch can end the motions. The browser sends the
    // media change on its next rendering step.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(async () => (await motions(page)).map((m) => [m.name, m.endedAt !== null]))
      .toEqual([
        ["corner.draw", true],
        ["records.drop", true],
      ]);
    const dashed = await page
      .locator("[data-road]")
      .evaluateAll((els) => els.filter((el) => el.getAttribute("style")?.includes("dash")).length);
    expect(dashed).toBe(0);
    expect(await paintedPixels(page)).toBeGreaterThan(0);
  });

  test("reduced motion fades both end states in over 150 ms", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/c/chi-halsted-roosevelt");
    const [draw, drop] = await bothMotions(page);
    // The end time is read on the frame after the tween ends, so a loaded runner adds a
    // frame or two. The ceiling only has to tell the 150 ms fade from the full motion,
    // so CI gets more slack, and the full lengths for this corner must stay above it.
    const ceiling = 150 + (process.env.CI ? 150 : 50);
    expect(expectedDrawMs(await roadCount(page))).toBeGreaterThan(ceiling);
    expect(expectedDropMs(await marksDrawn(page))).toBeGreaterThan(ceiling);
    for (const m of [draw, drop]) {
      expect(lasted(m)).toBeGreaterThanOrEqual(150 * 0.85);
      expect(lasted(m)).toBeLessThanOrEqual(ceiling);
    }
    const dashed = await page
      .locator("[data-road]")
      .evaluateAll((els) => els.filter((el) => el.getAttribute("style")?.includes("dash")).length);
    expect(dashed).toBe(0);
  });
});

test("NYC: stacked records show as spots whose counts add up to the count line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/c/nyc-atlantic-flatbush?nointro");
  const layer = page.getByTestId("record-layer");
  await expect(layer).toHaveAttribute("data-records", "674");
  const labels = page.locator("[data-spot-count]");
  await expect(labels.first()).toBeVisible();
  const counts = (await labels.evaluateAll((els) =>
    els.map((el) => Number(el.getAttribute("data-spot-count"))),
  )) as number[];
  const spots = Number(await layer.getAttribute("data-spots"));
  const singles = spots - counts.length;
  const total = counts.reduce((a, b) => a + b, 0) + singles;
  expect(Math.max(...counts)).toBe(655);
  expect(total).toBe(674);
  const line = await page.getByTestId("count-line").textContent();
  expect(Number(line?.match(/^(\d+) crash/)?.[1])).toBe(total);
  await expect(
    page.getByText("Each mark groups nearby crashes. The number is how many."),
  ).toBeVisible();
});

test("Chicago on a phone: spot counts never overlap, fit their boxes, and 10 or more always show", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/c/chi-halsted-roosevelt?nointro");
  const labels = page.locator("[data-spot-count]");
  await expect(labels.first()).toBeVisible();
  const stage = await page.getByTestId("record-layer").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  const boxes = await labels.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        count: Number(el.getAttribute("data-spot-count")),
        shown: !(el as HTMLElement).hidden,
        fits: el.scrollWidth <= el.clientWidth,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
    }),
  );
  const shown = boxes.filter((b) => b.shown);
  expect(shown.length).toBeGreaterThan(5);
  // Every spot of 10 or more, worked out from the records at the drawing's width, shows its own
  // count: the check fails if those labels vanish while smaller ones remain.
  const layer = page.getByTestId("record-layer");
  const widthPx = await layer.evaluate((el) => el.clientWidth);
  const spots = spotCountsAt("chi-halsted-roosevelt", widthPx);
  await expect(layer).toHaveAttribute("data-spots", String(spots.length));
  const big = bigCounts(spots);
  expect(big.length).toBeGreaterThan(5);
  expect(
    missingCounts(
      big,
      shown.map((b) => b.count),
    ),
  ).toEqual([]);
  for (const b of shown) {
    expect(b.fits).toBe(true);
    expect(b.left).toBeGreaterThanOrEqual(stage.left - 0.5);
    expect(b.top).toBeGreaterThanOrEqual(stage.top - 0.5);
    expect(b.right).toBeLessThanOrEqual(stage.right + 0.5);
    expect(b.bottom).toBeLessThanOrEqual(stage.bottom + 0.5);
  }
  const overlaps = shown.flatMap((a, i) =>
    shown
      .slice(i + 1)
      .filter(
        (b) =>
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5,
      )
      .map((b) => `${a.count} and ${b.count}`),
  );
  expect(overlaps).toEqual([]);
});

for (const slug of ["nyc-atlantic-flatbush", "chi-halsted-roosevelt"]) {
  test(`${slug} on a phone: counts stay nearest their own marks and clear of street names`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/c/${slug}?nointro`);
    const counts = page.locator("[data-spot-count]:not([hidden])");
    await expect(counts.first()).toBeVisible();
    const streets = page.locator("[data-leg]");
    await expect(streets.first()).toBeVisible();
    const layer = page.getByTestId("record-layer");
    const stage = await layer.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return { left, top, width, height, widthPx: el.clientWidth };
    });
    const spots = spotsAt(slug, stage.widthPx);
    await expect(layer).toHaveAttribute("data-spots", String(spots.length));
    await expect(counts).toHaveCount(spots.filter((s) => s.count > 1).length);
    // A street name is turned about its centre: its own size, its centre and its turn.
    const names = await streets.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const m = new DOMMatrix(getComputedStyle(el).transform);
        return {
          text: el.textContent ?? "",
          cx: (r.left + r.right) / 2,
          cy: (r.top + r.bottom) / 2,
          hw: (el as HTMLElement).offsetWidth / 2,
          hh: (el as HTMLElement).offsetHeight / 2,
          angle: Math.atan2(m.b, m.a),
        };
      }),
    );
    expect(names.length).toBeGreaterThan(0);
    const boxes = await counts.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { count: el.getAttribute("data-spot-count"), r: [r.left, r.top, r.right, r.bottom] };
      }),
    );
    // RecordLayer renders counts in spot order. Include single crashes as competing marks.
    const marks = spots.map((s) => ({
      count: s.count,
      x: stage.left + ((s.x + VIEW_HALF_M) / (2 * VIEW_HALF_M)) * stage.width,
      y: stage.top + ((VIEW_HALF_M - s.y) / (2 * VIEW_HALF_M)) * stage.height,
    }));
    const owners = marks.filter((m) => m.count > 1);
    console.info(
      `${slug}: checking ${boxes.length} counts against ${marks.length} marks at ${stage.widthPx} px`,
    );
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes).toHaveLength(owners.length);
    boxes.forEach(({ count, r: [left, top, right, bottom] }, i) => {
      const owner = owners[i];
      expect(Number(count)).toBe(owner.count);
      const distance = ({ x, y }: (typeof marks)[number]) =>
        Math.hypot(Math.max(left - x, x - right, 0), Math.max(top - y, y - bottom, 0));
      const nearestOther = Math.min(...marks.filter((m) => m !== owner).map(distance));
      expect(distance(owner), `${slug} count ${count} at spot ${i}`).toBeLessThan(nearestOther);
    });
    // Separating axis test on the four axes of the two boxes, with half a pixel of slack.
    const covers = (r: number[], n: (typeof names)[number]) => {
      const hw = (r[2] - r[0]) / 2;
      const hh = (r[3] - r[1]) / 2;
      const dx = n.cx - (r[0] + hw);
      const dy = n.cy - (r[1] + hh);
      const c = Math.abs(Math.cos(n.angle));
      const s = Math.abs(Math.sin(n.angle));
      const u = [Math.cos(n.angle), Math.sin(n.angle)];
      return (
        Math.abs(dx) < hw + n.hw * c + n.hh * s - 0.5 &&
        Math.abs(dy) < hh + n.hw * s + n.hh * c - 0.5 &&
        Math.abs(dx * u[0] + dy * u[1]) < n.hw + hw * c + hh * s - 0.5 &&
        Math.abs(-dx * u[1] + dy * u[0]) < n.hh + hw * s + hh * c - 0.5
      );
    };
    const hits = boxes.flatMap((b) =>
      names.filter((n) => covers(b.r, n)).map((n) => `${b.count} over ${n.text}`),
    );
    expect(hits).toEqual([]);
  });
}

test.describe("crash data credits", () => {
  for (const [slug, credit] of [
    ["nyc-atlantic-flatbush", /NYC Open Data/],
    ["chi-halsted-roosevelt", /City of Chicago/],
  ] as const) {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 664 },
      { width: 844, height: 390 },
    ]) {
      test(`${slug} at ${size.width}x${size.height} shows its stored credit on the first screen`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.goto(`/c/${slug}?nointro`);
        await expect(page.getByTestId("credits").getByText(credit).first()).toBeInViewport({
          ratio: 1,
        });
        await expect(page.getByTestId("credits")).toContainText("OpenStreetMap");
      });
    }
  }
});

test.describe("layout", () => {
  test("the drawing is capped by the window's height at every width", async ({ page }) => {
    for (const size of [
      { width: 768, height: 1024 },
      { width: 1000, height: 700 },
      { width: 844, height: 390 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      await page.goto("/c/chi-halsted-roosevelt?nointro");
      const box = await page.getByTestId("stage").boundingBox();
      // The cap: the window's height less 19rem, but never under 24rem.
      const cap = Math.max(24 * 16, size.height - 19 * 16);
      expect(box?.height, `${size.width}x${size.height}`).toBeLessThanOrEqual(cap + 1);
    }
  });
});

test.describe("Georgia", () => {
  test.describe.configure({ mode: "serial" });
  test.afterAll(() => setGeorgiaRowsPublic(false));

  const GA_CREDIT =
    /^Source: Georgia DOT Crash Data Dashboard, downloaded \d{4}-\d{2}-\d{2}\. Locations are approximate\.$/;

  test("rows hidden: no dots, and one plain count line", async ({ page }) => {
    setGeorgiaRowsPublic(false);
    await page.goto("/c/ga-chastain-frey");
    const count = page.getByTestId("count-line");
    await expect(count).toHaveText(
      /^\d+ crashes on file as of [A-Z][a-z]{2} \d{1,2}, \d{4}, within 40 m, .+\.$/,
    );
    await expect(count).not.toHaveText(/^0 crashes/);
    await expect(page.getByTestId("record-layer")).toHaveAttribute("data-records", "0");
    await expect(page.getByText("Counted, not drawn on this map.")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByName("bb:core-ready", "mark").length))
      .toBe(1);
    expect((await motions(page)).map((m) => m.name)).not.toContain("records.drop");
  });

  /**
   * Opens Georgia with its rows shown and the page clock standing still, then moves the clock on
   * until the drop is part way through. Returns the running drop.
   */
  async function pauseMidDrop(page: Page): Promise<Motion> {
    setGeorgiaRowsPublic(true);
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1_000);
    await page.goto("/c/ga-chastain-frey");
    await expect(page.getByTestId("record-layer")).not.toHaveAttribute("data-records", "0");
    for (let i = 0; i < 200; i++) {
      if ((await motions(page)).some((m) => m.name === "records.drop")) break;
      await page.clock.runFor(16);
    }
    await page.clock.runFor(96);
    const drop = (await motions(page)).find((m) => m.name === "records.drop");
    expect(drop, "records.drop started").toBeDefined();
    expect(drop!.endedAt, "records.drop still running").toBeNull();
    expect(await paintedPixels(page), "dots partly drawn").toBeGreaterThan(0);
    return drop!;
  }

  /**
   * Waits until the record layer's `data-records` is `want`, or with `not` anything else, while
   * the page clock stands still. A gate run once saw the page's Convex socket close (1013,
   * OptimisticConcurrencyControlFailure) just as SW_GDOT_PUBLIC changed. The client reconnects on
   * a page timer that a paused clock never fires, so a plain wait hung on the old records. Each try
   * that finds the old value jumps the clock 1 s, which fires that timer. GSAP counts a jump of
   * more than 500 ms as 33 ms (its lag smoothing), so a drop part way through moves on 33 ms.
   */
  async function waitForRecords(page: Page, want: string, not = false): Promise<void> {
    const layer = page.getByTestId("record-layer");
    const done = async () => ((await layer.getAttribute("data-records")) === want) !== not;
    await expect
      .poll(async () => {
        if (await done()) return true;
        await page.clock.fastForward(1_000);
        return done();
      })
      .toBe(true);
  }

  /**
   * Routes the page's Convex socket through the test, so a test can close it the way the backend
   * does (code 1013) at the moment that once made these tests hang. Returns the close and a count
   * of the connections the page has opened.
   */
  async function routeSync(page: Page) {
    let socket: WebSocketRoute | undefined;
    let connections = 0;
    await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (ws) => {
      ws.connectToServer();
      socket = ws;
      connections++;
    });
    return {
      close: async () => {
        expect(socket, "the page's Convex socket").toBeDefined();
        await socket!.close({ code: 1013, reason: "OptimisticConcurrencyControlFailure" });
      },
      connections: () => connections,
    };
  }

  for (const dropped of [false, true]) {
    const when = dropped ? ", with the socket closed as the rows change" : "";

    test(`rows turned off in the middle of the drop: the drawing clears${when}`, async ({
      page,
    }) => {
      const sync = dropped ? await routeSync(page) : undefined;
      await pauseMidDrop(page);
      await sync?.close();
      setGeorgiaRowsPublic(false);
      await waitForRecords(page, "0");
      expect(await paintedPixels(page)).toBe(0);
      if (sync) expect(sync.connections(), "the page reconnected").toBeGreaterThanOrEqual(2);
      await page.clock.runFor(2_000);
      expect(await paintedPixels(page)).toBe(0);
    });

    test(`records that change part way through the drop do not restart it${when}`, async ({
      page,
    }) => {
      const sync = dropped ? await routeSync(page) : undefined;
      const first = await pauseMidDrop(page);
      await sync?.close();
      setGeorgiaRowsPublic(false);
      await waitForRecords(page, "0");
      await sync?.close();
      setGeorgiaRowsPublic(true);
      await waitForRecords(page, "0", true);
      if (sync) expect(sync.connections(), "the page reconnected twice").toBeGreaterThanOrEqual(3);
      // The records came back while the drop still ran: without this, a drop that restarts on
      // new records would pass too, since records that come back after it ends start nothing.
      const back = (await motions(page)).filter((m) => m.name === "records.drop");
      expect(back).toHaveLength(1);
      expect(back[0].endedAt, "records.drop still running when the records came back").toBeNull();
      await page.clock.runFor(2_000);
      const drops = (await motions(page)).filter((m) => m.name === "records.drop");
      expect(drops).toHaveLength(1);
      expect(drops[0].startedAt).toBe(first.startedAt);
      expect(drops[0].endedAt).not.toBeNull();
      expect(await paintedPixels(page)).toBeGreaterThan(0);
    });
  }

  // 390x664 is a phone with Safari's bars showing; 844x390 is a phone on its side; 1000x700
  // and 768x1024 are a narrow window and a tablet.
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 390, height: 664 },
    { width: 844, height: 390 },
    { width: 1000, height: 700 },
    { width: 768, height: 1024 },
  ]) {
    test(`rows shown at ${size.width}x${size.height}: dots only, credit on screen`, async ({
      page,
    }) => {
      setGeorgiaRowsPublic(true);
      await page.setViewportSize(size);
      await page.goto("/c/ga-chastain-frey");
      await bothMotions(page);
      const layer = page.getByTestId("record-layer");
      await expect(layer).not.toHaveAttribute("data-records", "0");
      await expect(layer).toHaveAttribute("data-marks", "dots");
      const credit = page.getByTestId("credits").getByText(GA_CREDIT);
      await expect(credit).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("stage")).toBeInViewport();
      // The snapshot date never breaks at a hyphen: one box, on one line.
      const day = credit.getByText(/^\d{4}-\d{2}-\d{2}$/);
      expect(await day.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
      expect(await day.evaluate((el) => el.getClientRects().length)).toBe(1);
    });
  }
});

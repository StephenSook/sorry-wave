import { expect, test, type Page } from "@playwright/test";
import { landInJudgeRoom, landToLit, loopMotionsEnded, type Frame, type Motion } from "./loop-page";
import { canvas, open as openYears, settled } from "./machine-page";

// The timing of a land and of the years view, on a production build (the "timing" project in
// playwright.config.ts):
// the dev build's React checks add 50 to 90 ms to the frame in which the arrow lands, and nobody
// who opens the site gets that build. These run after every other spec, one at a time, so no
// other test shares the CPU. They save in a judge room, which never moves the public count. The
// words typed are TEST DATA.

/**
 * The longest frame allowed during the loop motions and the years view's tilt, in ms. Set from
 * CI on 2026-12-18: in 25 runs of a land on a production build, the longest gap between two
 * animation frames during the loop motions was 16.7 to 33.4 ms (p95 33.4 ms), and no long
 * animation frame was reported. That p95 plus one 60 Hz frame (16.7 ms) is 50.1 ms. The cut is
 * 50 ms, the line above which the browser reports a long animation frame at all. In 11 more runs
 * with this cut, no frame went over it, in the loop or in the tilt.
 */
const CUT_MS = 50;

/** Records each long animation frame (over 50 ms) from the start of the page. */
async function recordLongFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: { start: number; duration: number }[] = [];
    (window as unknown as { __loaf: typeof frames }).__loaf = frames;
    if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          frames.push({ start: e.startTime, duration: e.duration });
      }).observe({ type: "long-animation-frame", buffered: true });
    }
  });
}

/**
 * From now on, the start time of every animation frame, so frames under 50 ms show too. Runs
 * only in these tests, from the moment the corner is ready.
 */
async function recordEveryFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const starts: number[] = [];
    (window as unknown as { __raf: number[] }).__raf = starts;
    const tick = (time: number) => {
      starts.push(time);
      if (starts.length < 10_000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** The longest gap between two animation frames that overlaps a loop motion, in ms. */
function longestFrame(starts: number[], ran: Motion[]): number {
  let longest = 0;
  for (let i = 1; i < starts.length; i++) {
    const [from, to] = [starts[i - 1]!, starts[i]!];
    if (ran.some((m) => from < (m.endedAt ?? Infinity) && to > m.startedAt))
      longest = Math.max(longest, to - from);
  }
  return longest;
}

/** Writes the run's numbers to the report and to the CI log. */
function report(name: string, numbers: Record<string, unknown>): void {
  const description = JSON.stringify(numbers);
  test.info().annotations.push({ type: name, description });
  console.log(name, description);
}

test("the pile lights within 100 ms of the land, with no long frame during the loop motions", async ({
  page,
}) => {
  await recordLongFrames(page);
  await landInJudgeRoom(page, () => recordEveryFrame(page));
  const gap = await landToLit(page);
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]\d*$/);
  const ran = await loopMotionsEnded(page);

  const supported = await page.evaluate(() =>
    PerformanceObserver.supportedEntryTypes.includes("long-animation-frame"),
  );
  expect(supported, "this browser reports long animation frames").toBe(true);
  const { frames, starts } = await page.evaluate(() => ({
    frames: (window as unknown as { __loaf: Frame[] }).__loaf,
    starts: (window as unknown as { __raf: number[] }).__raf,
  }));
  const inLoop = frames.filter(
    (f) =>
      f.duration > 50 &&
      ran.some((m) => f.start < (m.endedAt ?? Infinity) && f.start + f.duration > m.startedAt),
  );
  report("loop-timing", {
    landToLitMs: Number(gap.toFixed(1)),
    longestFrameMs: Number(longestFrame(starts, ran).toFixed(1)),
    framesSeen: starts.length,
    longFramesInLoopMs: inLoop.map((f) => Number(f.duration.toFixed(1))),
    cutMs: CUT_MS,
  });
  expect(starts.length, "animation frames were recorded through the loop").toBeGreaterThan(30);
  // Soft, so a run that breaks both bounds reports both.
  expect.soft(gap).toBeGreaterThanOrEqual(0);
  expect.soft(gap).toBeLessThanOrEqual(100);
  expect.soft(inLoop.filter((f) => f.duration > CUT_MS)).toEqual([]);

  // Not vacuous: a frame made longer than the cut on purpose, after the loop, shows up in the
  // same observer.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          const end = performance.now() + 150;
          while (performance.now() < end) {
            // Busy on purpose.
          }
          resolve();
        }),
      ),
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __loaf: Frame[] }).__loaf.some((f) => f.duration > 100),
      ),
    )
    .toBe(true);
});

test("reduced motion: the pile still lights within 100 ms of the land", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await landInJudgeRoom(page);
  const gap = await landToLit(page);
  report("loop-timing-reduced", { landToLitMs: Number(gap.toFixed(1)) });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(100);
});

test("a press finishes the tilt within 100 ms", async ({ page }) => {
  await page.addInitScript(() =>
    window.addEventListener("keydown", () => performance.mark("test-skip"), {
      once: true,
      capture: true,
    }),
  );
  await openYears(page);
  await expect(canvas(page)).toHaveAttribute("data-phase", "tilting");
  await page.keyboard.press("Escape");
  await settled(page);
  const delay = await page.evaluate(
    () =>
      performance.getEntriesByName("machine.tilt:end")[0]!.startTime -
      performance.getEntriesByName("test-skip")[0]!.startTime,
  );
  report("tilt-press", { delayMs: Number(delay.toFixed(1)) });
  expect(delay).toBeGreaterThanOrEqual(0);
  expect(delay).toBeLessThanOrEqual(100);
});

test("the tilt and the sweep run at their set lengths, with no long frame during the tilt", async ({
  page,
}) => {
  await recordLongFrames(page);
  await openYears(page);
  await settled(page);
  const stats = await page.evaluate(() => {
    const time = (s: string) => performance.getEntriesByName(s)[0]!.startTime;
    const [from, to] = [time("machine.tilt:start"), time("machine.tilt:end")];
    return {
      tilt: to - from,
      sweep: time("time.sweep:end") - time("time.sweep:start"),
      supported: PerformanceObserver.supportedEntryTypes.includes("long-animation-frame"),
      long: (window as unknown as { __loaf: Frame[] }).__loaf.filter(
        // Every frame that overlaps the tilt: a frame's start is its first task's, which can
        // come before the mark that starts the tilt.
        (f) => f.duration > 50 && f.start < to && f.start + f.duration > from,
      ),
    };
  });
  report("tilt-sweep", {
    tiltMs: Number(stats.tilt.toFixed(1)),
    sweepMs: Number(stats.sweep.toFixed(1)),
    longFramesInTiltMs: stats.long.map((f) => Number(f.duration.toFixed(1))),
    cutMs: CUT_MS,
  });
  expect(stats.supported).toBe(true);
  expect.soft(stats.long.filter((f) => f.duration > CUT_MS)).toEqual([]);
  expect.soft(Math.abs(stats.tilt - 1200)).toBeLessThan(180);
  expect.soft(Math.abs(stats.sweep - 800)).toBeLessThan(120);
});

test("a drag's snap to a month lands soon after the pointer lets go", async ({ page }) => {
  await openYears(page);
  await settled(page);
  const handle = page.getByTestId("date-handle");
  await handle.scrollIntoViewIfNeeded();
  const rect = (await handle.boundingBox())!;
  const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
  await page.mouse.move(x, y);
  // When the snap is slow, the run says what held the main thread.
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
  for (const offset of [25, 50, 75]) await page.mouse.move(x, y + offset);
  await page.mouse.up();
  // The snap is a 160 ms tween. Timed with the page's own clock (pointerup to the first
  // data-snapped="true"), not with Playwright's polling, whose round trip adds its own delay.
  // In 12 CI runs on a production build it took 150 to 167 ms (p95 167 ms). The bound adds one
  // late frame as the loop measured it (33.4 ms): 200 ms. On the dev server the bound was 400 ms
  // on CI and 250 ms locally.
  const snapBoundMs = 200;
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
    report("drag-snap", { upToSnapMs, boundMs: snapBoundMs, longFrames: drag.loaf });
  }
  expect(upToSnapMs).not.toBeNull();
  expect(upToSnapMs!).toBeLessThanOrEqual(snapBoundMs);
});

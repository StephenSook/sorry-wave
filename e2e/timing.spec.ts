import { expect, test, type Page } from "@playwright/test";
import { landInJudgeRoom, landToLit, loopMotionsEnded, type Frame, type Motion } from "./loop-page";

// The timing of a land, on a production build (the "timing" project in playwright.config.ts):
// the dev build's React checks add 50 to 90 ms to the frame in which the arrow lands, and nobody
// who opens the site gets that build. These run after every other spec, one at a time, so no
// other test shares the CPU. They save in a judge room, which never moves the public count. The
// words typed are TEST DATA.

/** The longest frame allowed during the loop motions, in ms. */
const CUT_MS = 100;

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
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(100);
  expect(inLoop.filter((f) => f.duration > CUT_MS)).toEqual([]);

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

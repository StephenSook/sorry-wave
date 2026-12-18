import { expect, test, type Page } from "@playwright/test";
import {
  CHI,
  openCorner,
  removeAccount,
  removeSaved,
  save,
  TEXT,
  typeAndDraw,
  WEST_ON_ROOSEVELT,
} from "./loop-page";

// The loop on the corner page: a refused microphone, and the timing of a land. These save in
// a public room off the public corner, or in a judge room, so they never move the public
// count that e2e/two-tabs.spec.ts watches. The words typed are TEST DATA.

interface Motion {
  name: string;
  startedAt: number;
  endedAt: number | null;
}
interface Frame {
  start: number;
  duration: number;
}

const LOOP_MOTIONS = ["arrow.follow", "arrow.land", "pile.light"];

test("Tap it retries a failed geometry download on the same page", async ({ page }) => {
  let loads = 0;
  await page.route(/\.wasm(?:\?|$)/, async (route) => {
    if (route.request().resourceType() === "fetch" && ++loads === 1) {
      await route.fulfill({ status: 503, body: "" });
    } else await route.continue();
  });
  await page.goto("/c/chi-halsted-roosevelt?nointro");
  await expect.poll(() => loads).toBe(1);
  await expect(page.getByTestId("loop")).toHaveAttribute("data-ready", "false");
  await page.getByRole("button", { name: "Tap it" }).click();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
  // The street buttons appear only once the retry loads, and focus follows them there.
  await expect(page.getByTestId("leg-picker").getByRole("button").first()).toBeFocused();
  expect(loads).toBe(2);
});

test("the review sheet removes an introduced name and keeps the turn and street", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, `${TEXT} I was with my friend Ran and a dog.`);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const kept = page.getByRole("group", { name: "Kept" });
  await expect(kept.getByRole("button")).toHaveText(
    `${TEXT} I was with my friend [name] and a dog.`.split(" "),
  );
  await kept.getByRole("button", { name: "Remove dog." }).click();
  await expect(kept.getByRole("button", { name: "Remove dog." })).toHaveCount(0);
});

test("removing a correction blocks Save until Undo", async ({ page }) => {
  await openCorner(page, "&judge");
  await typeAndDraw(page, "A car turning left almost hit me, sorry, my right");
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const button = page.getByRole("button", { name: "Save", exact: true });
  await expect(button).toBeEnabled();
  await page.getByRole("button", { name: "Remove right" }).click();
  await expect(button).toBeDisabled();
  await expect(page.getByText("These words no longer match the arrow.")).toBeVisible();
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(button).toBeEnabled();
});

async function motions(page: Page): Promise<Motion[]> {
  return page.evaluate(() => {
    const probe = (window as unknown as { __corner?: { motion: Motion[] } }).__corner;
    return probe?.motion.map((m) => ({ ...m })) ?? [];
  });
}

/** Lands the test sentence in a judge room, which never touches the public count. */
async function landInJudgeRoom(page: Page): Promise<void> {
  await openCorner(page, "&judge");
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await save(page, true);
  await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
}

/** Milliseconds from the bb:arrow-land mark to the bb:pile-lit mark (the first changed frame). */
async function landToLit(page: Page): Promise<number> {
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:pile-lit").length))
    .toBe(1);
  return page.evaluate(() => {
    const [land] = performance.getEntriesByName("bb:arrow-land");
    const [lit] = performance.getEntriesByName("bb:pile-lit");
    return lit!.startTime - land!.startTime;
  });
}

test("mic denied: MIC BLOCKED shows, the typed path still lands, nothing goes to AssemblyAI", async ({
  page,
  context,
}) => {
  const partner: string[] = [];
  await context.route(/assemblyai\.com/, async (route) => {
    partner.push(route.request().url());
    await route.abort();
  });
  page.on("websocket", (ws) => {
    if (/assemblyai/.test(ws.url())) partner.push(ws.url());
  });
  // Refuse the microphone the way a browser does when the person says no.
  await page.addInitScript(() => {
    const refuse = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: refuse });
  });

  await openCorner(page);
  await page.getByRole("button", { name: "Tell what happened" }).click();
  await expect(page.getByText("Mic blocked")).toBeVisible();

  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await save(page, false);
  const arrow = page.getByTestId("voice-arrow");
  await expect(arrow).toHaveAttribute("data-look", "landed");
  await expect(arrow).toHaveAttribute("data-engine", "typed");
  await expect(page.getByText("Mic blocked")).toHaveCount(0);
  await expect(page.getByText(/^Same way as \d+ on file$/)).toBeVisible();
  expect(partner).toEqual([]);

  await page.getByRole("button", { name: "Tell what happened" }).click();
  await expect(page.getByText("Mic blocked")).toBeVisible();
  await page.getByRole("button", { name: "Tap it" }).click();
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await page.getByRole("button", { name: "Left", exact: true }).click();
  await save(page, false);
  await expect(arrow).toHaveAttribute("data-look", "landed");
  await expect(arrow).toHaveAttribute("data-engine", "tap");
  await expect(page.getByText("Mic blocked")).toHaveCount(0);
  await expect(page.getByText(/^Same way as \d+ on file$/)).toBeVisible();
  expect(partner).toEqual([]);
});

/** Pixels of the record layer's 2D canvas: the accent yellow (#ffd21f), and white ink. */
async function markPixels(page: Page): Promise<{ accent: number; ink: number }> {
  return page.getByTestId("record-layer").evaluate((canvas: HTMLCanvasElement) => {
    const g = canvas.getContext("2d")!;
    const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
    let accent = 0;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g2, b, a] = [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
      if (a > 0 && r > 200 && g2 > 170 && g2 < 235 && b < 120) accent++;
      else if (a > 0 && r > 200 && g2 > 200 && b > 200) ink++;
    }
    return { accent, ink };
  });
}
const accentPixels = async (page: Page) => (await markPixels(page)).accent;

// The fill and the ring count (unit tests in RecordLayer.test.tsx): this checks that the accent
// reaches the real canvas only after a land.
test("after a land, the record layer shows the accent on the matching marks, and none before", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openCorner(page, "&judge");
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-spots", /^[1-9]/);
  // Before a story lands, the marks are white rings (drawn, so the canvas is not blank) with
  // no accent.
  await expect.poll(async () => (await markPixels(page)).ink).toBeGreaterThan(100);
  expect(await accentPixels(page)).toBe(0);
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await save(page, false);
  try {
    await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]/);
    await expect.poll(() => accentPixels(page)).toBeGreaterThan(30);
  } finally {
    await removeSaved(page);
  }
});

test("Take it back removes the story this page just saved", async ({ page }) => {
  await openCorner(page, "&judge");
  // The years view keeps the landed arrow selected until it hears that arrow was taken back.
  await page.evaluate(() => {
    const heard: { type: string; detail: unknown }[] = [];
    (window as unknown as { __heard: typeof heard }).__heard = heard;
    for (const type of ["bb:arrow-land", "bb:arrow-taken-back"])
      window.addEventListener(type, (e) => heard.push({ type, detail: (e as CustomEvent).detail }));
  });
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await save(page, false);
  await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
  const accountId = await page.getByTestId("loop").getAttribute("data-account");
  expect(accountId).not.toBeNull();

  await page.getByRole("button", { name: "Take it back" }).click();
  await expect(
    page.getByText("Taken back. It no longer counts, and its words are deleted."),
  ).toBeVisible();
  await expect(page.getByTestId("loop")).not.toHaveAttribute("data-account");
  const heard = await page.evaluate(
    () => (window as unknown as { __heard: { type: string; detail: { id: string } }[] }).__heard,
  );
  // One land, then the take-back of that same arrow.
  expect(heard.map((h) => h.type)).toEqual(["bb:arrow-land", "bb:arrow-taken-back"]);
  expect(heard[1]!.detail).toEqual({ slug: CHI, id: heard[0]!.detail.id });
  // The Take it back button is gone, so focus goes to the start of a new telling (WCAG 2.4.3).
  await expect(page.getByRole("button", { name: "Tell what happened" })).toBeFocused();
  // The server already removed it: a second removal changes nothing.
  expect(await removeAccount(page, accountId!)).toBe(false);
});

test("the scrub compiles its patterns while the corner sits idle", async ({ page }) => {
  // warmScrub runs the scrub a pattern at a time in idle time, so the consent sheet's scrub is
  // quick. The loop tests below type at once and do not wait for it: a judge may not either.
  await openCorner(page, "&judge");
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:scrub-warm").length), {
      timeout: 10_000,
    })
    .toBe(1);
});

test("the pile lights within 100 ms of the land, with no long frame during the loop motions", async ({
  page,
}) => {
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
  await landInJudgeRoom(page);

  const gap = await landToLit(page);
  test.info().annotations.push({ type: "land-to-lit-ms", description: gap.toFixed(1) });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(100);
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]\d*$/);

  // Every loop motion ran and ended.
  await expect
    .poll(async () => {
      const list = await motions(page);
      return LOOP_MOTIONS.filter((name) => list.some((m) => m.name === name && m.endedAt !== null))
        .length;
    })
    .toBe(LOOP_MOTIONS.length);
  const ran = (await motions(page)).filter((m) => LOOP_MOTIONS.includes(m.name));

  const supported = await page.evaluate(() =>
    PerformanceObserver.supportedEntryTypes.includes("long-animation-frame"),
  );
  expect(supported, "this browser reports long animation frames").toBe(true);
  const frames = await page.evaluate(
    () => (window as unknown as { __loaf: { start: number; duration: number }[] }).__loaf,
  );
  // Locally the cut is 50 ms, the browser's own line for a long frame. Shared CI runners
  // add scheduling noise (single frames of 51.2 and 53.4 ms have failed there), so on CI
  // the cut is 100 ms, still well under a stall anyone would see. Every frame over 50 ms
  // is reported either way.
  const cutMs = process.env.CI ? 100 : 50;
  const inLoop = frames.filter(
    (f: Frame) =>
      f.duration > 50 &&
      ran.some((m) => f.start < (m.endedAt ?? Infinity) && f.start + f.duration > m.startedAt),
  );
  const long = inLoop.filter((f: Frame) => f.duration > cutMs);
  test.info().annotations.push({
    type: "long-frames",
    description: `${frames.length} long animation frames seen; in the loop motions ${inLoop.length} over 50 ms (${inLoop.map((f: Frame) => f.duration.toFixed(1)).join(", ") || "none"}), ${long.length} over the ${cutMs} ms cut`,
  });
  expect(long).toEqual([]);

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

test("reduced motion: the arrow lands with a fade and the pile still lights within 100 ms", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await landInJudgeRoom(page);
  const gap = await landToLit(page);
  test.info().annotations.push({ type: "land-to-lit-ms", description: gap.toFixed(1) });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(100);
  // No ring pulse under reduced motion: the ring stays clear.
  await expect(page.getByTestId("land-ring")).toHaveCSS("opacity", "0");
});

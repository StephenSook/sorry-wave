import { expect, test, type Page } from "@playwright/test";
import {
  CHI,
  landInJudgeRoom,
  landToLit,
  LOOP_MOTIONS,
  loopMotionsEnded,
  openCorner,
  removeAccount,
  removeSaved,
  save,
  TEXT,
  typeAndDraw,
  WEST_ON_ROOSEVELT,
} from "./loop-page";

// The loop on the corner page: a refused microphone, and what a land does. These save in a
// public room off the public corner, or in a judge room, so they never move the public count
// that e2e/two-tabs.spec.ts watches. The words typed are TEST DATA. The timing of a land is in
// e2e/timing.spec.ts, on a production build.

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
// reaches the real canvas once the arrow waits for Save, and stays when the story lands.
test("the record layer shows the accent on the matching marks before Save and after the land, and none before the arrow", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openCorner(page, "&judge");
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-spots", /^[1-9]/);
  // Before there is an arrow, the marks are white rings (drawn, so the canvas is not blank)
  // with no accent.
  await expect.poll(async () => (await markPixels(page)).ink).toBeGreaterThan(100);
  expect(await accentPixels(page)).toBe(0);
  await typeAndDraw(page, TEXT);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]/);
  await expect.poll(() => accentPixels(page)).toBeGreaterThan(30);
  await save(page, false);
  try {
    await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
    await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]/);
    expect(await accentPixels(page)).toBeGreaterThan(30);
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
  // quick. The lands here and in e2e/timing.spec.ts type at once and do not wait for it: a
  // judge may not either.
  await openCorner(page, "&judge");
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("bb:scrub-warm").length), {
      timeout: 10_000,
    })
    .toBe(1);
});

test("a land lights the pile and runs every loop motion to its end", async ({ page }) => {
  await landInJudgeRoom(page);
  // Timed on a production build in e2e/timing.spec.ts; here only that the pile lit after it.
  expect(await landToLit(page)).toBeGreaterThanOrEqual(0);
  await expect(page.getByTestId("record-layer")).toHaveAttribute("data-lit", /^[1-9]\d*$/);
  // By name, not by count: on a slow machine the follow from "Draw it" can end before the
  // street is picked, and then the list holds two arrow.follow runs.
  const ran = await loopMotionsEnded(page);
  expect([...new Set(ran.map((m) => m.name))].sort()).toEqual([...LOOP_MOTIONS].sort());
});

test("reduced motion: the arrow lands with a fade, the ring stays clear and the pile lights", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await landInJudgeRoom(page);
  expect(await landToLit(page)).toBeGreaterThanOrEqual(0);
  // No ring pulse under reduced motion: the ring stays clear.
  await expect(page.getByTestId("land-ring")).toHaveCSS("opacity", "0");
});

test.describe("on a 1440 x 900 screen", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("before Save, the arrow, the match line and the whole card are on screen together", async ({
    page,
  }) => {
    await openCorner(page, "&judge");
    await typeAndDraw(page, TEXT);
    await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
    const card = page.getByRole("region", { name: "Check your words" });
    await expect(card).toBeFocused();
    // The finished card: its words checked and Save ready, so it has its full height.
    await expect(card.getByRole("group", { name: "Kept" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await expect(page.getByTestId("waiting-match")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("voice-arrow")).toBeInViewport({ ratio: 1 });
    await expect(card).toBeInViewport({ ratio: 1 });
    // The drawing's top is on screen too, not scrolled off for the card. The record layer
    // covers the drawing; its box is measured from the top of the screen.
    const drawing = await page.getByTestId("record-layer").boundingBox();
    expect(drawing?.y).toBeGreaterThanOrEqual(0);
    await card.getByRole("button", { name: "Don't save" }).click();
  });
});

test.describe("on a phone held sideways, 844 x 390", () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test("before Save, the card beside the drawing comes to the top of the screen", async ({
    page,
  }) => {
    await openCorner(page, "&judge");
    await typeAndDraw(page, TEXT);
    await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
    const card = page.getByRole("region", { name: "Check your words" });
    await expect(card).toBeFocused();
    await expect(card.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    // Side by side, the drawing ends above the card's top, yet it is not above the card: the
    // card, too tall to fit with the drawing, comes to the top as before.
    await expect.poll(async () => (await card.boundingBox())?.y).toBeLessThan(390 / 4);
    await expect(card.getByRole("heading", { name: "Check your words" })).toBeInViewport({
      ratio: 1,
    });
    await card.getByRole("button", { name: "Don't save" }).click();
  });
});

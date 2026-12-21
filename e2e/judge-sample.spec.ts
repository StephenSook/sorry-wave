import { expect, test } from "@playwright/test";
import { openCorner, save, TEXT, WEST_ON_ROOSEVELT } from "./loop-page";
import { canvas, stubHistory } from "./machine-page";

const CHIP = `Use the sample: ${TEXT}`;

test("in the judge room, the sample fills the typed box in one press and draws to the street question", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Type it" }).click();
  // What sits under the chip must not move when the chip is used.
  const below = page.getByRole("button", { name: "Leave judge room", exact: true });
  // Measured on the page, not the viewport: the click and the focus may scroll.
  const top = () => below.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const before = await top();
  await page.getByRole("button", { name: CHIP }).click();
  const box = page.getByRole("textbox", { name: "Type what happened" });
  await expect(box).toHaveValue(TEXT);
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0);
  expect(await top()).toBe(before);
  await page.getByRole("button", { name: "Draw it" }).click();
  await expect(page.getByRole("button", { name: WEST_ON_ROOSEVELT })).toBeVisible();
});

test("in the judge room, Try the sample fills the box and draws in one tap", async ({ page }) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Try the sample" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toHaveValue(TEXT);
  await expect(page.getByTestId("voice-arrow")).toHaveAttribute("data-look", "draft");
  // The step it opens takes focus: the street to choose, not the box.
  await expect(page.getByTestId("leg-picker").locator("button:focus")).toHaveCount(1);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Don't save" }).click();
});

type TapFrame = { fromLeg: string | null; start: string; arrows: number };
const FRAMES = 30;

test("in the judge room, the street a person taps is the only arrow drawn from the first frame", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Try the sample" }).click();
  await expect(page.getByTestId("arrow-path")).toHaveCount(2);
  // Where each option's approach starts, read before the tap. An arrow grows from its start,
  // so the start holds while it draws.
  const startOf = async (fromLeg: string) =>
    (
      await page
        .locator(`[data-testid="arrow-path"][data-from-leg="${fromLeg}"] [data-segment="approach"]`)
        .getAttribute("d")
    )?.split("L")[0];
  const west = await startOf("roosevelt-w");
  expect(west).toMatch(/^M-?[\d.]+ -?[\d.]+$/);
  expect(await startOf("roosevelt-e")).not.toBe(west);
  // Every painted frame from the tap on: which arrow, where its approach starts, how many.
  await page.evaluate((count) => {
    const frames: TapFrame[] = [];
    Object.assign(window, { tapFrames: frames });
    const sample = () => {
      const arrow = document.querySelector('[data-testid="arrow-path"]');
      frames.push({
        fromLeg: arrow?.getAttribute("data-from-leg") ?? null,
        start:
          arrow?.querySelector('[data-segment="approach"]')?.getAttribute("d")?.split("L")[0] ?? "",
        arrows: document.querySelectorAll('[data-testid="arrow-path"]').length,
      });
      if (frames.length < count) requestAnimationFrame(sample);
    };
    document.addEventListener("click", () => requestAnimationFrame(sample), {
      capture: true,
      once: true,
    });
  }, FRAMES);
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  const card = page.getByRole("region", { name: "Check your words" });
  await expect(card).toBeVisible();
  const frames = () =>
    page.evaluate(() => (window as unknown as { tapFrames: TapFrame[] }).tapFrames);
  await expect.poll(async () => (await frames()).length).toBe(FRAMES);
  // The other street's arrow, even for one frame, shows a movement the person did not choose.
  expect(await frames()).toEqual(
    Array.from({ length: FRAMES }, () => ({ fromLeg: "roosevelt-w", start: west, arrows: 1 })),
  );
  await card.getByRole("button", { name: "Don't save" }).click();
});

test("after a saved arrow, the sample's arrows grow from their own starts, never out of it", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  // A saved movement neither of the sample's options draws: from the west, straight on.
  await page.getByRole("button", { name: "Tap it" }).click();
  await page.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await page.getByRole("button", { name: "Straight", exact: true }).click();
  await save(page, false);
  const arrow = page.getByTestId("voice-arrow");
  await expect(arrow).toHaveAttribute("data-look", "landed");
  // Every painted frame from the sample's tap on: each arrow and where its approach starts.
  await page.evaluate((count) => {
    const frames: { fromLeg: string | null; start: string }[][] = [];
    Object.assign(window, { sampleFrames: frames });
    const sample = () => {
      frames.push(
        [...document.querySelectorAll('[data-testid="arrow-path"]')].map((path) => ({
          fromLeg: path.getAttribute("data-from-leg"),
          start:
            path.querySelector('[data-segment="approach"]')?.getAttribute("d")?.split("L")[0] ?? "",
        })),
      );
      if (frames.length < count) requestAnimationFrame(sample);
    };
    document.addEventListener("click", () => requestAnimationFrame(sample), {
      capture: true,
      once: true,
    });
  }, FRAMES);
  await page.getByRole("button", { name: "Try the sample" }).click();
  await expect(arrow).toHaveAttribute("data-look", "draft");
  await expect(page.getByTestId("arrow-path")).toHaveCount(2);
  const frames = () =>
    page.evaluate(
      () =>
        (window as unknown as { sampleFrames: { fromLeg: string | null; start: string }[][] })
          .sampleFrames,
    );
  await expect.poll(async () => (await frames()).length).toBe(FRAMES);
  // An arrow grows from its start, so its start holds from its first frame: the settled one.
  const settled = await page.getByTestId("arrow-path").evaluateAll((paths) =>
    paths.map((path) => ({
      fromLeg: path.getAttribute("data-from-leg"),
      start:
        path.querySelector('[data-segment="approach"]')?.getAttribute("d")?.split("L")[0] ?? "",
    })),
  );
  expect(settled.map((s) => s.fromLeg).sort()).toEqual(["roosevelt-e", "roosevelt-w"]);
  // Frames before the sample's drafts show at most the saved arrow; from the first draft frame
  // on, every frame is the two drafts at their own starts.
  const all = await frames();
  const first = all.findIndex((frame) => frame.length === 2);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(first).toBeLessThanOrEqual(5);
  expect(all.slice(0, first).every((frame) => frame.length <= 1)).toBe(true);
  expect(all.slice(first)).toEqual(all.slice(first).map(() => settled));
});

test("from the years view, Try the sample brings the drawing back with focus on a street", async ({
  page,
}) => {
  await stubHistory(page);
  await openCorner(page, "&judge");
  await page.getByTestId("stage").getByRole("radio", { name: "Years" }).check();
  await expect(canvas(page)).toBeVisible();
  await page.getByRole("button", { name: "Try the sample" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Now" })).toBeChecked();
  // The street buttons opened while the drawing was hidden; focus still reaches them.
  await expect(page.getByTestId("leg-picker").locator("button:focus")).toHaveCount(1);
});

test("the public corner offers no sample", async ({ page }) => {
  await openCorner(page);
  await expect(page.getByRole("button", { name: "Try the sample" })).toHaveCount(0);
  await page.getByRole("button", { name: "Type it" }).click();
  await expect(page.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Use the sample/ })).toHaveCount(0);
});

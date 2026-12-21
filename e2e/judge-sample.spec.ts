import { expect, test } from "@playwright/test";
import { openCorner, TEXT, WEST_ON_ROOSEVELT } from "./loop-page";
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

type TapFrame = { start: string; arrows: number };
const FRAMES = 30;

test("in the judge room, the street a person taps is the only arrow drawn from the first frame", async ({
  page,
}) => {
  await openCorner(page, "&judge");
  await page.getByRole("button", { name: "Try the sample" }).click();
  await expect(page.getByTestId("arrow-path")).toHaveCount(2);
  // Every painted frame from the tap on: where the arrow's approach starts, and how many arrows.
  await page.evaluate((count) => {
    const frames: TapFrame[] = [];
    Object.assign(window, { tapFrames: frames });
    const sample = () => {
      const approach = document.querySelector(
        '[data-testid="arrow-path"] [data-segment="approach"]',
      );
      frames.push({
        start: approach?.getAttribute("d")?.split("L")[0] ?? "",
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
  const approach = page.getByTestId("arrow-path").locator('[data-segment="approach"]');
  const start = (await approach.getAttribute("d"))?.split("L")[0];
  expect(start).toMatch(/^M-?[\d.]+ -?[\d.]+$/);
  // The other street's arrow, even for one frame, shows a movement the person did not choose.
  expect(await frames()).toEqual(Array.from({ length: FRAMES }, () => ({ start, arrows: 1 })));
  await card.getByRole("button", { name: "Don't save" }).click();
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

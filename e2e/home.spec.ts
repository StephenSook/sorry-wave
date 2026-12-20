import { expect, test } from "@playwright/test";
import { SHARE_BOX, typeAndDraw } from "./loop-page";
import { CONVEX_SITE_URL } from "./urls";

test("home page shows the live health status from the local Convex backend", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sorry Wave" })).toBeVisible();
  const status = page.getByTestId("backend-status");
  await expect(status).toHaveAttribute("data-state", "ok");
  await expect(status).toHaveText("Backend: live");
});

test("HTTP action answers at /api/health", async ({ request }) => {
  const response = await request.get(`${CONVEX_SITE_URL}/api/health`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

const LINE =
  "Nearly got hit crossing? Say what happened. Watch it land on the real corner, next to every crash on file.";

// Other specs add public stories while this one runs, so the corner may hold an arrow or none.
for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`home at ${size.width}x${size.height} shows the live corner, the line and Tell yours without scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const corner = page.getByTestId("home-corner");
    const tell = page.getByRole("link", { name: "Tell yours" });
    await expect(corner.locator('[data-layer="roads"]')).toBeVisible();
    await expect(corner.getByTestId("record-layer")).toHaveAttribute("data-records", /^[1-9]/);
    await expect(
      corner.getByTestId("voice-arrow").or(page.getByText("No stories yet")),
    ).toBeVisible();
    await expect(corner).toHaveAccessibleName(/^Halsted St and Roosevelt Rd\. \d+ crash/);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // The top of the first screen holds the corner, not empty space.
    expect((await corner.boundingBox())?.y).toBeLessThan(size.height * 0.25);
    await expect(corner).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(LINE)).toBeInViewport({ ratio: 1 });
    await expect(tell).toBeInViewport({ ratio: 1 });
  });
}

// A visitor's story must count, so the main button never opens the judge room. These tests save
// nothing: the first stops at the save sheet.
test("Tell yours opens the public campus corner, and its save sheet offers the public corner", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Tell yours" }).click();
  await expect(page).toHaveURL(/\/c\/ga-chastain-frey$/);
  await expect(page.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  await expect(page.getByText("Judge room. Saving here adds 0 to the public count.")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("loop")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  // TEST DATA.
  await typeAndDraw(page, "A car on Chastain turning right onto Frey almost hit me.");
  const sheet = page.getByRole("region", { name: "Check your words" });
  const street = page.getByRole("button", { name: /^From the .* on Chastain Rd$/ }).first();
  await expect(sheet.or(street).first()).toBeVisible();
  if (await street.isVisible()) await street.click();
  await expect(
    sheet.getByRole("checkbox", { name: SHARE_BOX.public, exact: true }),
  ).not.toBeChecked();
  await sheet.getByRole("button", { name: "Don't save" }).click();
  // Home and the corners keep their plain addresses after that visit.
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Tell yours" })).toHaveAttribute(
    "href",
    "/c/ga-chastain-frey",
  );
});

test("home's judge link opens the judge room with the talk control ready", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Open the Chicago judge room" }).click();
  await expect(page).toHaveURL(/\/c\/chi-halsted-roosevelt\?judge$/);
  await expect(page.getByText("Judge room. Saving here adds 0 to the public count.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tell what happened" })).toBeVisible();
});

import { expect, test } from "@playwright/test";
import { CHI, save, TEXT, WEST_ON_ROOSEVELT } from "./loop-page";
import { CONVEX_SITE_URL } from "./urls";

test("the About itinerary leads to a typed judge save and its evidence", async ({ page }) => {
  await page.goto("/about#judges");
  const steps = page.getByRole("region", { name: "For judges" }).getByRole("listitem");
  await expect(steps).toHaveCount(6);
  const popup = page.waitForEvent("popup");
  await steps.nth(0).getByRole("link").click();
  const room = await popup;
  await expect(room).toHaveURL(`/c/${CHI}?judge`);
  await expect(room.getByText("Judge room. Saving here adds 0 to the public count.")).toBeVisible();
  await expect(room.getByTestId("loop")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });

  // Step 2: Try the sample types the sentence shown on About and draws it.
  await expect(steps.nth(1)).toContainText("Try the sample");
  const sample = await steps.nth(1).getByText(TEXT, { exact: true }).innerText();
  await room.getByRole("button", { name: "Try the sample" }).click();
  await expect(room.getByRole("textbox", { name: "Type what happened" })).toHaveValue(sample);
  const arrow = room.getByTestId("voice-arrow");
  await expect(arrow).toHaveAttribute("data-look", "draft");
  await expect(arrow.getByTestId("arrow-path")).toHaveCount(2);
  await expect(arrow.getByTestId("arrow-path").first()).toBeVisible();
  await expect(room.getByText("Which way were they coming? Tap a street.")).toBeVisible();
  // Step 3 names the same button the judge room shows.
  await expect(steps.nth(2)).toContainText(WEST_ON_ROOSEVELT);
  await room.getByRole("button", { name: WEST_ON_ROOSEVELT }).click();
  await expect(arrow).toHaveAttribute("data-look", "solid");
  await expect(room.getByRole("region", { name: "Check your words" })).toBeVisible();
  await save(room, false);
  await expect(arrow).toHaveAttribute("data-look", "landed");
  await expect(room.getByText("Match", { exact: true })).toBeVisible();
  await expect(room.getByText(/^Same way as [1-9]\d* on file$/)).toBeVisible();
  await expect(room.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  await room.close();

  const commands = ["proof", "stats"].map((path) => `curl ${CONVEX_SITE_URL}/api/${path}`);
  await expect(steps.nth(5).locator("code")).toHaveText(commands);
  await steps.nth(4).getByRole("link").click();
  await expect(page).toHaveURL("/proof");
  const chicago = page.getByTestId(`proof-${CHI}`);
  await expect(chicago.getByText(/crashes within/)).toBeVisible();
  await expect(chicago.getByText(/^Snapshot sha256 [a-f0-9]{64}$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kernel parity" })).toBeVisible();
  // The scorecard at the top repeats the verdict; this is the section that shows its working.
  const parity = page.locator("section", { has: page.locator("#proof-parity") });
  await expect(parity.getByText("Counts match", { exact: true })).toBeVisible();
  for (const command of commands)
    await expect(page.getByText(command, { exact: true })).toBeVisible();
});

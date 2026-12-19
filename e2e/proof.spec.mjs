import { readdirSync, readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { scan, undatedCounts } from "../scripts/check-facts.mjs";

// Every committed snapshot's digest. A corner on the page with another digest is local test
// data (the labelled Georgia fixture, shown while a Georgia test has the switch on), not a
// documented snapshot, so its numbers are not checked against docs/facts.json.
const committed = readdirSync("data/snapshots").map(
  (slug) => JSON.parse(readFileSync(`data/snapshots/${slug}/manifest.json`, "utf8")).sha256,
);

test("the browser shows only documented numbers on the proof page", async ({ page }) => {
  await page.goto("/proof");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  // The heading shows while the page still says "Checking snapshots...", with no numbers to
  // check. Wait for the records and for Speed to load: its list, or the line saying no
  // telling has been measured yet.
  await expect(main.getByTestId("proof-nyc-atlantic-flatbush")).toBeVisible();
  await expect(main.locator("section:has(#proof-speed) [data-live]")).toBeVisible();
  // Live readings (the Speed list) and test-data corners are hidden before the text is read.
  const scanned = await main.evaluate((root, digests) => {
    for (const el of root.querySelectorAll("[data-live]")) el.style.display = "none";
    let kept = 0;
    let hid = 0;
    for (const item of root.querySelectorAll('[data-testid^="proof-"]')) {
      if (digests.includes(item.querySelector("code")?.textContent ?? "")) kept++;
      else {
        item.style.display = "none";
        hid++;
      }
    }
    // The scorecard adds every corner up, so with test data on the page its total is test
    // data too. With only committed snapshots it is checked like any other number.
    const total = root.querySelector('a[href="#proof-records"]');
    if (!total) throw Error("No crash records total in the scorecard");
    if (hid) total.style.display = "none";
    return kept;
  }, committed);
  // The two public city snapshots are always seeded, so a scan that kept fewer read nothing.
  expect(scanned).toBeGreaterThanOrEqual(2);
  const facts = JSON.parse(readFileSync("docs/facts.json", "utf8"));
  const text = await main.innerText();
  const result = scan("/proof", text, facts);
  expect(result.errors).toEqual([]);
  // Each count says the day it was on file. A live page may show a later daily check.
  const dated = undatedCounts("/proof", text, facts, { live: true });
  expect(dated.errors).toEqual([]);
  expect(dated.counts).toBeGreaterThanOrEqual(scanned);
});

test("the proof page links the labeled comments and shows the movement score", async ({ page }) => {
  const heldOut = JSON.parse(readFileSync("data/evals/setB2/result.json", "utf8"));
  const score = JSON.parse(readFileSync("data/evals/setB/result.json", "utf8"));
  // Each label status starts its own sentence on the page.
  const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  await page.goto("/proof");
  const section = page.getByRole("region", { name: "Drawn right" });
  // The held-out set leads; set B follows as the comments the grammar was tuned on.
  await expect(section).toContainText(`Drawn right ${heldOut.right} of ${heldOut.n} real comments`);
  await expect(section).toContainText(`. ${sentence(heldOut.labelStatus)}.`);
  await expect(section).toContainText(heldOut.sha256);
  await expect(section.getByRole("link", { name: "set B2", exact: true })).toHaveAttribute(
    "href",
    /\/data\/evals\/setB2\/items\.jsonl$/,
  );
  await expect(
    section.getByRole("heading", { level: 3, name: "The comments we tuned the grammar on" }),
  ).toBeVisible();
  await expect(section).toContainText(`Drawn right ${score.right} of ${score.n} real comments`);
  await expect(section).toContainText(`. ${sentence(score.labelStatus)}.`);
  await expect(section).toContainText(score.sha256);
  await expect(section.getByRole("link", { name: "set B", exact: true })).toHaveAttribute(
    "href",
    /\/data\/evals\/setB\/items\.jsonl$/,
  );
  await expect(section).toContainText(
    "Set A (NHTSA CISS) dropped: its public crash files carry no narratives.",
  );
});

test("a shared link to a section opens the page at that section", async ({ page }) => {
  // The page loads as its own chunk and its sections wait for data, both after the router
  // first looks for the anchor.
  await page.goto("/proof#proof-speed");
  const speed = page.getByRole("heading", { level: 2, name: "Speed" });
  await expect(speed).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test("opening /proof from a link leaves focus on its heading after the page loads", async ({
  page,
}) => {
  await page.goto("/about");
  await expect(page.getByRole("heading", { level: 1, name: "About" })).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Proof", exact: true }).click();
  await expect(page.getByRole("list", { name: "At a glance" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Proof" })).toBeFocused();
});

test("a jump link opened cold in a new tab lands on its section", async ({ page, context }) => {
  await page.goto("/proof");
  const href = await page
    .getByRole("navigation", { name: "On this page" })
    .getByRole("link", { name: "Read-only API" })
    .getAttribute("href");
  const tab = await context.newPage();
  await tab.goto(`/proof${href}`);
  await expect(tab.getByRole("heading", { level: 2, name: "Read-only API" })).toBeInViewport();
});

test("at 390 px the page fits the screen and only the jump links scroll sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/proof");
  const nav = page.getByRole("navigation", { name: "On this page" });
  await expect(nav.getByRole("link", { name: "Read-only API" })).toBeAttached();
  await expect(page.getByRole("list", { name: "At a glance" })).toBeVisible();
  const widths = await nav.evaluate((el) => ({
    page: document.documentElement.scrollWidth,
    screen: window.innerWidth,
    shown: el.clientWidth,
    links: el.scrollWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.screen);
  // The links are wider than the screen, so the row itself scrolls.
  expect(widths.links).toBeGreaterThan(widths.shown);
  expect(widths.shown).toBeLessThanOrEqual(widths.screen);
});

test("the local clerk shows both test refusals on demand", async ({ page }) => {
  await page.goto("/proof");
  const clerk = page.getByRole("region", { name: "Corner clerk" });
  await expect(clerk).toHaveAttribute("data-live");
  await clerk.getByRole("button", { name: "Try a revoked key" }).click();
  await expect(clerk).toContainText("test backend");
  await expect(clerk.getByText('403 {"error":"clerk_key_revoked"}')).toBeVisible();
  await expect(clerk.getByText('403 {"error":"missing story:publish"}')).toBeVisible();
});

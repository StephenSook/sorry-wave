import { expect, test } from "@playwright/test";

// The watch on the daily crash-record refresh (docs/RECORDS-REFRESH.md). It reads the line a judge
// reads: /proof says "Checked <day>." while the corner's last good check is under 48 hours old, and
// "Not updated since <day>." after that, with the city's reason when the run knew one. So a job
// that stops, or fails two days running, fails this run and prints that line.
//
// Daily only: a city site that is down for two days must not stop a deploy.
const REFRESHED = ["chi-halsted-roosevelt", "nyc-atlantic-flatbush"];

test(
  "the daily refresh checked Chicago and New York in the last 48 hours",
  { tag: "@daily" },
  async ({ page }) => {
    await page.goto("/proof");
    for (const slug of REFRESHED) {
      await expect
        .soft(page.getByTestId(`fresh-${slug}`), slug)
        .toHaveText(/^Crash records through \d{4}-\d{2}-\d{2}\. Checked \d{4}-\d{2}-\d{2}\.$/);
    }
  },
);

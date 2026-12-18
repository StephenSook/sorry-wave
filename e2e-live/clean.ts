import { expect, type Page } from "@playwright/test";

/**
 * Collects what makes a page unclean: console errors, uncaught page errors, failed requests and
 * HTTP errors. Start it before `page.goto`, then pass the list to expectClean.
 */
export function collect(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => {
    // Navigating away aborts requests still in flight; that is not a failure of the page.
    if (r.failure()?.errorText !== "net::ERR_ABORTED") {
      problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
    }
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("/nope")) {
      problems.push(`http ${r.status()}: ${r.url()}`);
    }
  });
  return problems;
}

/**
 * Scrolls to the bottom so the parts below the fold load (the time view, the lidar floor), waits
 * for the network to settle, then checks the page logged nothing unclean and shows no empty
 * "Not built yet" frame.
 */
export async function expectClean(page: Page, problems: string[]) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForLoadState("networkidle");
  expect(problems).toEqual([]);
  await expect(page.getByText(/not built yet/i)).toHaveCount(0);
}

/** The mutations and actions one frame of the Convex sync protocol sends, as "Mutation path". */
export function writesIn(frame: string): string[] {
  let message: { type?: unknown; udfPath?: unknown };
  try {
    message = JSON.parse(frame) as typeof message;
  } catch {
    // Not JSON: the protocol's frames all are, so record it rather than miss a write.
    return [`unreadable frame ${frame.slice(0, 40)}`];
  }
  return message.type === "Mutation" || message.type === "Action"
    ? [`${message.type} ${String(message.udfPath)}`]
    : [];
}

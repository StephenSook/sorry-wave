import { expect, test } from "@playwright/test";

test("a browser error sends no spoken text to the error transport", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("backend-status")).toBeVisible();
  // Import the same module Vite serves to the app. Capture envelopes in memory.
  const report = await page.evaluate(async () => {
    const path = "/src/sentry.ts";
    const { initSentry } = (await import(path)) as typeof import("../src/sentry");
    const messages: string[] = [];
    initSentry("https://public@example.invalid/1", {
      transport: () => ({
        async send(envelope) {
          messages.push(JSON.stringify(envelope));
          return { statusCode: 200 };
        },
        async flush() {
          return true;
        },
      }),
    });
    const error = new Error("test-speech-fragment");
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    return messages;
  });
  expect(report.join("")).toContain("Browser error");
  expect(report.join("")).not.toContain("test-speech-fragment");
});

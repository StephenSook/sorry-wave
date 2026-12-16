import { defineConfig, devices } from "@playwright/test";

// Runs e2e-live against the deployed site. Override the target with LIVE_URL.
const LIVE_URL = process.env.LIVE_URL ?? "https://moonlit-salmon-276.convex.site";

export default defineConfig({
  testDir: "./e2e-live",
  retries: 0,
  reporter: "list",
  use: {
    baseURL: LIVE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

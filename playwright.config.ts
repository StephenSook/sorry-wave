import { defineConfig, devices } from "@playwright/test";
import { APP_URL, CONVEX_SITE_URL, CONVEX_URL } from "./e2e/urls";

// Runs against the anonymous local Convex backend (no account, nothing in the
// cloud) and the Vite dev server. Locally, already-running servers are reused.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: APP_URL,
    trace: "retain-on-failure",
  },
  // The seed project runs scripts/seed.mjs against the local backend once, before any spec.
  projects: [
    { name: "seed", testMatch: /seed\.setup\.ts$/ },
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, dependencies: ["seed"] },
  ],
  webServer: [
    {
      command: "npm run dev:backend",
      // Ready only once the functions are pushed: /version answers as soon as the
      // backend binary starts, before any function or HTTP route exists.
      url: `${CONVEX_SITE_URL}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: "npm run dev",
      url: APP_URL,
      reuseExistingServer: !process.env.CI,
      env: { VITE_CONVEX_URL: CONVEX_URL },
    },
  ],
});

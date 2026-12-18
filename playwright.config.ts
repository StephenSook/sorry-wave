import { defineConfig, devices } from "@playwright/test";
import { APP_URL, CONVEX_SITE_URL, CONVEX_URL, PROD_URL } from "./e2e/urls";

// Runs against the anonymous local Convex backend (no account, nothing in the cloud). The
// specs run on the Vite dev server, except e2e/timing.spec.ts: frame timing runs on a
// production build served by vite preview, which is what people get (the dev build's React
// checks add 50 to 90 ms to the frame in which an arrow lands). Locally, an already-running
// backend and dev server are reused; the production build is always built fresh.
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
  projects: [
    // Seeds the corners first (e2e/seed.setup.ts), once per run.
    { name: "seed", testMatch: /seed\.setup\.ts$/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["seed"],
      testIgnore: /timing\.spec\.ts$/,
    },
    // After every other spec, one test at a time, so no other test shares the CPU while a
    // frame is timed.
    {
      name: "timing",
      testMatch: /timing\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"], baseURL: PROD_URL },
      dependencies: ["chromium"],
      fullyParallel: false,
    },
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
    {
      // Its own folder, so it never touches dist/ (what scripts/deploy.sh ships).
      command:
        "npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e --port 4173 --strictPort --host 127.0.0.1",
      url: PROD_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_CONVEX_URL: CONVEX_URL },
    },
  ],
});

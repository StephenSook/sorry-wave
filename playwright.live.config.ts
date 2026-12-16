import { defineConfig, devices } from "@playwright/test";

// Runs e2e-live against the deployed site. Override the target with LIVE_URL.
const LIVE_URL = process.env.LIVE_URL ?? "https://moonlit-salmon-276.convex.site";

// The weekly funding check (@weekly) makes a paid call, so a plain `npm run e2e:live` leaves it
// out. The weekly Live run sets SW_WEEKLY=1 and passes --grep @weekly; without the variable that
// run finds no tests and fails.
const WEEKLY = process.env.SW_WEEKLY === "1";

export default defineConfig({
  testDir: "./e2e-live",
  retries: 0,
  reporter: "list",
  ...(WEEKLY ? {} : { grepInvert: /@weekly/ }),
  use: {
    baseURL: LIVE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

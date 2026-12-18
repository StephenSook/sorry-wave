import { defineConfig, devices } from "@playwright/test";
import { NO_PRESENCE_KEY } from "./src/components/presenceSkip";

// Runs e2e-live against the deployed site. Override the target with LIVE_URL.
const LIVE_URL = process.env.LIVE_URL ?? "https://moonlit-salmon-276.convex.site";

/**
 * Every page the suite opens starts with NO_PRESENCE_KEY set, so test tabs spend none of the
 * day's "here now" heartbeats. e2e-live/presence.spec.ts clears it: the one live presence check.
 * This saves cost and is not a control: any client can skip heartbeats anyway.
 */
const NO_PRESENCE = {
  cookies: [],
  origins: [
    {
      origin: new URL(LIVE_URL).origin,
      localStorage: [{ name: NO_PRESENCE_KEY, value: "1" }],
    },
  ],
};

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
    storageState: NO_PRESENCE,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

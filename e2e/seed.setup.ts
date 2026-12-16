// Seeds the local backend's corners before the e2e specs run (scripts/seed.mjs: the committed
// NYC and Chicago snapshots, and the Georgia corners with no rows unless the private files
// exist). It refuses any deployment that is not local. Every call is idempotent, so a reused
// local backend that is already seeded changes nothing.
import { execFileSync } from "node:child_process";
import { test as setup } from "@playwright/test";

setup("seed the local corners", () => {
  setup.setTimeout(240_000);
  execFileSync("npm", ["run", "seed"], { stdio: "inherit" });
});

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Runs `npx convex ...` against the anonymous local backend the e2e run starts, and nothing
// else. It refuses to run when a deploy key is set or when .env.local names a cloud deployment,
// so a test can never touch a real deployment.

const ROOT = join(import.meta.dirname, "..");

function localDeployment(): string {
  if (process.env.CONVEX_DEPLOY_KEY) {
    throw new Error("CONVEX_DEPLOY_KEY is set; the e2e helpers run against the local backend only");
  }
  const envLocal = join(ROOT, ".env.local");
  const line = existsSync(envLocal)
    ? readFileSync(envLocal, "utf8")
        .split("\n")
        .find((l) => l.startsWith("CONVEX_DEPLOYMENT="))
    : undefined;
  const name = line?.slice("CONVEX_DEPLOYMENT=".length).split("#")[0].trim().replace(/^"|"$/g, "");
  if (!name || !/^(anonymous|local):[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error(`.env.local does not name a local Convex deployment (got "${name ?? ""}")`);
  }
  return name;
}

/**
 * The environment for any process that talks to Convex from the e2e run: the checked local
 * deployment, with every variable that could point it at another deployment taken out.
 */
export function localConvexEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CONVEX_DEPLOYMENT: localDeployment() };
  delete env.CONVEX_DEPLOY_KEY;
  delete env.CONVEX_SELF_HOSTED_URL;
  delete env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  return env;
}

/** Runs one Convex CLI command on the local deployment and returns its standard output. */
export function localConvex(args: string[]): string {
  return execFileSync("npx", ["convex", ...args], {
    cwd: ROOT,
    env: localConvexEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
}

/** Shows or hides Georgia rows on the local backend (the SW_GDOT_PUBLIC switch). */
export function setGeorgiaRowsPublic(shown: boolean): void {
  if (shown) localConvex(["env", "set", "SW_GDOT_PUBLIC", "1"]);
  else localConvex(["env", "remove", "SW_GDOT_PUBLIC"]);
}

export { ROOT };

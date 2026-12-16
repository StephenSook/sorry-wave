// Deploy-secret guard for GitHub Actions.
// 1. deploy.yml is the only workflow that names the deploy secrets or the
//    production environment, and it runs only after a successful CI run that a
//    push to main in this repository started. Pull requests never reach it.
// 2. No workflow uses pull_request_target, and no workflow but deploy.yml uses
//    workflow_run.
// 3. No other workflow reads any secret except GITHUB_TOKEN.
// The production environment itself releases its secrets only to main; that
// rule lives in the repository settings, outside these files.
// Usage: node scripts/check-workflows.mjs [--selftest]
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const DEPLOY_FILE = "deploy.yml";
const CI_NAME = "CI";
const DEPLOY_SECRETS = ["CONVEX_DEPLOY_KEY", "SENTRY_AUTH_TOKEN"];
const REQUIRED_IF = [
  "github.event.workflow_run.conclusion == 'success'",
  "github.event.workflow_run.event == 'push'",
  "github.event.workflow_run.head_branch == 'main'",
  "github.event.workflow_run.head_repository.full_name == github.repository",
];
const MIN_WORKFLOWS = 3;

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function envName(job) {
  const env = job.environment;
  if (env === undefined) return undefined;
  return typeof env === "string" ? env : env?.name;
}

/** Returns a list of problems; empty means the workflows pass. */
export function checkWorkflows(dir) {
  const problems = [];
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  if (files.length < MIN_WORKFLOWS) {
    problems.push(
      `found ${files.length} workflow files in ${dir}, expected at least ${MIN_WORKFLOWS}`,
    );
    return problems;
  }
  if (!files.includes(DEPLOY_FILE)) problems.push(`${DEPLOY_FILE} is missing`);

  let ciFound = false;
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    const wf = parse(text);
    if (!wf || typeof wf !== "object") {
      problems.push(`${file}: not a YAML mapping`);
      continue;
    }
    if (wf.name === CI_NAME) ciFound = true;
    const on = wf.on ?? wf[true];
    const triggers = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on ?? {});
    if (triggers.includes("pull_request_target")) {
      problems.push(`${file}: uses pull_request_target`);
    }
    if (file !== DEPLOY_FILE && triggers.includes("workflow_run")) {
      problems.push(`${file}: only ${DEPLOY_FILE} may use workflow_run`);
    }

    const secretsRead = [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    const jobs = Object.entries(wf.jobs ?? {});
    if (jobs.length === 0) problems.push(`${file}: has no jobs`);

    if (file !== DEPLOY_FILE) {
      for (const name of secretsRead) {
        if (name !== "GITHUB_TOKEN") problems.push(`${file}: reads secrets.${name}`);
      }
      if (/\bsecrets\s*:\s*inherit\b/.test(text)) problems.push(`${file}: passes secrets: inherit`);
      for (const [id, job] of jobs) {
        if (envName(job) !== undefined) {
          problems.push(`${file}: job ${id} uses environment ${envName(job)}`);
        }
      }
      continue;
    }

    // deploy.yml
    const expectedOn = {
      workflow_run: { workflows: [CI_NAME], types: ["completed"], branches: ["main"] },
    };
    if (!same(on, expectedOn)) {
      problems.push(
        `${file}: trigger must be exactly ${JSON.stringify(expectedOn)}, got ${JSON.stringify(on)}`,
      );
    }
    if (!same(wf.permissions, { contents: "read" })) {
      problems.push(`${file}: permissions must be exactly { contents: read }`);
    }
    for (const name of secretsRead) {
      if (!DEPLOY_SECRETS.includes(name))
        problems.push(`${file}: reads unexpected secrets.${name}`);
    }
    for (const name of DEPLOY_SECRETS) {
      if (!secretsRead.includes(name)) problems.push(`${file}: never reads secrets.${name}`);
    }
    for (const [id, job] of jobs) {
      if (envName(job) !== "production") {
        problems.push(`${file}: job ${id} must run in the production environment`);
      }
      const cond = String(job.if ?? "").replace(/\s+/g, " ");
      for (const clause of REQUIRED_IF) {
        if (!cond.includes(clause)) problems.push(`${file}: job ${id} if is missing ${clause}`);
      }
      if (/\|\|/.test(cond)) problems.push(`${file}: job ${id} if must not contain ||`);
    }
  }
  if (!ciFound) problems.push(`no workflow is named ${CI_NAME}, so ${DEPLOY_FILE} would never run`);
  return problems;
}

const GOOD_CI = `name: CI
on:
  push:
  pull_request:
jobs:
  unit:
    runs-on: ubuntu-24.04
    steps:
      - run: npm test
`;
const GOOD_LIVE = `name: Live
on:
  schedule:
    - cron: "17 9 * * *"
jobs:
  live:
    runs-on: ubuntu-24.04
    steps:
      - run: npm run e2e:live
`;
const GOOD_DEPLOY = `name: Deploy
on:
  workflow_run:
    workflows: [CI]
    types: [completed]
    branches: [main]
permissions:
  contents: read
jobs:
  deploy:
    if: >-
      github.event.workflow_run.conclusion == 'success' &&
      github.event.workflow_run.event == 'push' &&
      github.event.workflow_run.head_branch == 'main' &&
      github.event.workflow_run.head_repository.full_name == github.repository
    runs-on: ubuntu-24.04
    environment:
      name: production
    steps:
      - env:
          CONVEX_DEPLOY_KEY: \${{ secrets.CONVEX_DEPLOY_KEY }}
          SENTRY_AUTH_TOKEN: \${{ secrets.SENTRY_AUTH_TOKEN }}
        run: bash scripts/deploy.sh
`;

function selftest() {
  const cases = [
    ["the good set passes", {}, true],
    [
      "a deploy on every push fails",
      { "deploy.yml": GOOD_DEPLOY.replace(/workflow_run:[\s\S]*?branches: \[main\]/, "push:") },
      false,
    ],
    [
      "a deploy on pull requests fails",
      { "deploy.yml": GOOD_DEPLOY.replace("workflow_run:", "pull_request:\n  workflow_run:") },
      false,
    ],
    [
      "a deploy without the push check fails",
      { "deploy.yml": GOOD_DEPLOY.replace("github.event.workflow_run.event == 'push' &&", "") },
      false,
    ],
    [
      "a deploy if with an or fails",
      {
        "deploy.yml": GOOD_DEPLOY.replace(
          "github.event.workflow_run.conclusion == 'success' &&",
          "github.event.workflow_run.conclusion == 'success' || true &&",
        ),
      },
      false,
    ],
    [
      "a deploy outside the production environment fails",
      { "deploy.yml": GOOD_DEPLOY.replace("name: production", "name: staging") },
      false,
    ],
    [
      "CI reading a deploy secret fails",
      {
        "ci.yml": GOOD_CI.replace(
          "- run: npm test",
          "- run: npm test\n        env:\n          K: ${{ secrets.CONVEX_DEPLOY_KEY }}",
        ),
      },
      false,
    ],
    [
      "CI using the production environment fails",
      {
        "ci.yml": GOOD_CI.replace(
          "runs-on: ubuntu-24.04",
          "runs-on: ubuntu-24.04\n    environment: production",
        ),
      },
      false,
    ],
    [
      "pull_request_target fails",
      { "ci.yml": GOOD_CI.replace("pull_request:", "pull_request_target:") },
      false,
    ],
    ["a missing deploy file fails", { "deploy.yml": null }, false],
  ];
  let failed = 0;
  for (const [label, overrides, shouldPass] of cases) {
    const dir = mkdtempSync(join(tmpdir(), "check-workflows-"));
    try {
      const files = {
        "ci.yml": GOOD_CI,
        "live.yml": GOOD_LIVE,
        "deploy.yml": GOOD_DEPLOY,
        ...overrides,
      };
      for (const [name, body] of Object.entries(files)) {
        if (body !== null) writeFileSync(join(dir, name), body);
      }
      if (overrides["deploy.yml"] === null) writeFileSync(join(dir, "other.yml"), GOOD_LIVE);
      const problems = checkWorkflows(dir);
      const passed = problems.length === 0;
      if (passed === shouldPass) {
        console.log(`selftest ok: ${label}`);
      } else {
        failed += 1;
        console.error(`selftest FAILED: ${label}: ${problems.join("; ") || "no problems found"}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return failed === 0;
}

if (process.argv.includes("--selftest")) {
  process.exit(selftest() ? 0 : 1);
} else {
  const problems = checkWorkflows(".github/workflows");
  if (problems.length > 0) {
    for (const p of problems) console.error(`check-workflows: ${p}`);
    process.exit(1);
  }
  console.log("check-workflows: deploy secrets reach only the main-branch deploy after green CI.");
}

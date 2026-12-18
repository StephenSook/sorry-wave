// Deploy-secret guard for GitHub Actions.
// 1. deploy.yml is the only workflow that names the deploy secrets or the
//    production environment, and it runs only after a successful CI run that a
//    push to main in this repository started. Pull requests never reach it.
// 2. No workflow uses pull_request_target, and no workflow but deploy.yml uses
//    workflow_run.
// 3. No other workflow reads any secret except GITHUB_TOKEN.
// 4. Every job that drives a browser (npm run e2e, npm run e2e:live, playwright test or
//    scripts/deploy.sh) runs in the official Playwright image whose tag equals the locked
//    @playwright/test version, pinned by digest (one digest across every job), as the
//    runner's user 1001. No step runs `playwright install`:
//    the image already holds the browsers and their system packages, so no apt mirror is
//    on the path (an apt mirror 403 once failed a green tree on main).
// 5. Every `uses:` (a step's action or a job's reusable workflow) is a local
//    ./ path or owner/repo[/path]@<40 lowercase hex>: a full commit SHA, so a
//    moved or hijacked tag cannot change what runs. Keep the tag as a comment.
// 6. Every job sets a positive timeout-minutes, except a job that calls a
//    reusable workflow (GitHub does not allow the key there).
// The production environment itself releases its secrets only to main; that
// rule lives in the repository settings, outside these files.
// Usage: node scripts/check-workflows.mjs [--selftest]
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { runCheck } from "./check-cli.mjs";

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
const BROWSER_STEP =
  /\bnpm run(?:-script)? e2e(?::live)?\b|\bplaywright test\b|scripts\/deploy\.sh/;
const INSTALL_STEP = /\bplaywright install\b/;
const RUNNER_UID = "1001";
const PINNED_USES = /^(?:\.\/\S+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^@\s]+)?@[0-9a-f]{40})$/;

/** Every `uses:` value in a job: the job's own reusable workflow and each step's action. */
function usesValues(job) {
  const values = job.uses === undefined ? [] : [job.uses];
  for (const step of job.steps ?? []) if (step?.uses !== undefined) values.push(step.uses);
  return values.map(String);
}

/** The values of every --user / -u flag in a container's docker options. */
function userFlags(options) {
  const tokens = String(options ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const users = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const eq = /^(?:--user|-u)=(.*)$/.exec(tok);
    if (eq) users.push(eq[1]);
    else if (tok === "--user" || tok === "-u") users.push(tokens[i + 1] ?? "");
  }
  return users;
}

/** The locked @playwright/test version, which the container tag must match. */
function lockedPlaywrightVersion() {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const version = lock.packages?.["node_modules/@playwright/test"]?.version;
  if (typeof version !== "string") throw new Error("package-lock.json has no @playwright/test");
  return version;
}

/** Every step's command text, with runs of spaces and tabs collapsed to one space. */
function stepText(job) {
  return (job.steps ?? [])
    .map((s) => `${s.run ?? ""} ${s.uses ?? ""}`.replace(/[ \t]+/g, " "))
    .join("\n");
}

/** Problems with one job's browser setup; adds the job's image to `images`. */
function browserProblems(file, id, job, playwrightVersion, images) {
  const problems = [];
  const steps = stepText(job);
  if (INSTALL_STEP.test(steps)) {
    problems.push(`${file}: job ${id} runs playwright install; use the Playwright image instead`);
  }
  if (!BROWSER_STEP.test(steps)) return problems;
  const tag = `mcr.microsoft.com/playwright:v${playwrightVersion}-noble`;
  const container = typeof job.container === "string" ? { image: job.container } : job.container;
  const image = String(container?.image ?? "");
  const pinned = image.startsWith(`${tag}@sha256:`) && /@sha256:[0-9a-f]{64}$/.test(image);
  if (!pinned) {
    problems.push(
      `${file}: job ${id} drives a browser, so its container must be ${tag}@sha256:<digest>` +
        " (read the digest from the registry when Playwright is bumped)",
    );
    return problems;
  }
  images.add(image);
  const users = userFlags(container.options);
  if (users.length !== 1 || users[0] !== RUNNER_UID) {
    problems.push(`${file}: job ${id} container must run as exactly one --user ${RUNNER_UID}`);
  }
  return problems;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function envName(job) {
  const env = job.environment;
  if (env === undefined) return undefined;
  return typeof env === "string" ? env : env?.name;
}

/**
 * Returns a list of problems; empty means the workflows pass. When `stats` is given,
 * it is filled with how many workflow files, jobs and uses: lines were read.
 */
export function checkWorkflows(dir, { playwrightVersion, stats } = {}) {
  const problems = [];
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const counts = stats ?? {};
  counts.files = files.length;
  counts.jobs = 0;
  counts.uses = 0;
  if (files.length < MIN_WORKFLOWS) {
    problems.push(
      `found ${files.length} workflow files in ${dir}, expected at least ${MIN_WORKFLOWS}`,
    );
    return problems;
  }
  if (!files.includes(DEPLOY_FILE)) problems.push(`${DEPLOY_FILE} is missing`);

  let ciFound = false;
  let usesChecked = 0;
  const images = new Set();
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
    counts.jobs += jobs.length;
    for (const [id, job] of jobs) {
      problems.push(...browserProblems(file, id, job, playwrightVersion, images));
      // A job that calls a reusable workflow cannot set timeout-minutes; the called jobs do.
      const timeout = job["timeout-minutes"];
      if (job.uses === undefined && !(typeof timeout === "number" && timeout > 0)) {
        problems.push(
          `${file}: job ${id} needs timeout-minutes (a positive number, about 4 times its` +
            " measured run time), so a hung job cannot burn the default 6 hours",
        );
      }
      for (const uses of usesValues(job)) {
        usesChecked += 1;
        if (!PINNED_USES.test(uses)) {
          problems.push(
            `${file}: job ${id} uses ${uses}; pin it as owner/repo@<full 40-character commit SHA>` +
              " (resolve the tag with gh api) or use a local ./ path",
          );
        }
      }
    }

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
    // actions: read lets scripts/last-deploy.mjs list this workflow's runs; nothing writes.
    if (!same(wf.permissions, { contents: "read", actions: "read" })) {
      problems.push(`${file}: permissions must be exactly { contents: read, actions: read }`);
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
  if (images.size > 1) {
    problems.push(`browser jobs use ${images.size} different Playwright images; pin one digest`);
  }
  if (!ciFound) problems.push(`no workflow is named ${CI_NAME}, so ${DEPLOY_FILE} would never run`);
  if (usesChecked === 0)
    problems.push("no uses: found in any workflow, so the pin check proved nothing");
  counts.uses = usesChecked;
  return problems;
}

const PINNED_CHECKOUT = `actions/checkout@${"0123456789abcdef".repeat(2)}01234567 # v7`;
const GOOD_CI = `name: CI
on:
  push:
  pull_request:
jobs:
  unit:
    runs-on: ubuntu-24.04
    timeout-minutes: 3
    steps:
      - uses: ${PINNED_CHECKOUT}
      - run: npm test
`;
const GOOD_LIVE = `name: Live
on:
  schedule:
    - cron: "17 9 * * *"
jobs:
  live:
    runs-on: ubuntu-24.04
    timeout-minutes: 4
    container:
      image: mcr.microsoft.com/playwright:v9.9.9-noble@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
      options: --user 1001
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
  actions: read
jobs:
  deploy:
    if: >-
      github.event.workflow_run.conclusion == 'success' &&
      github.event.workflow_run.event == 'push' &&
      github.event.workflow_run.head_branch == 'main' &&
      github.event.workflow_run.head_repository.full_name == github.repository
    runs-on: ubuntu-24.04
    timeout-minutes: 4
    container:
      image: mcr.microsoft.com/playwright:v9.9.9-noble@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
      options: --user 1001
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
      "a deploy whose token can write to actions fails",
      { "deploy.yml": GOOD_DEPLOY.replace("actions: read", "actions: write") },
      false,
    ],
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
    [
      "a browser job outside the Playwright container fails",
      { "live.yml": GOOD_LIVE.replace(/ {4}container:\n.*\n.*\n/, "") },
      false,
    ],
    [
      "a container tag other than the locked version fails",
      { "live.yml": GOOD_LIVE.replace("v9.9.9-noble", "v9.9.8-noble") },
      false,
    ],
    [
      "a container without a digest fails",
      { "live.yml": GOOD_LIVE.replace(/@sha256:[0-9a-f]{64}/, "") },
      false,
    ],
    [
      "a malformed digest fails, even when every job shares it",
      {
        "live.yml": GOOD_LIVE.replace(/@sha256:a{64}/, "@sha256:abc"),
        "deploy.yml": GOOD_DEPLOY.replace(/@sha256:a{64}/, "@sha256:abc"),
      },
      false,
    ],
    [
      "two browser jobs on different digests fail",
      { "live.yml": GOOD_LIVE.replace(/@sha256:a{64}/, `@sha256:${"b".repeat(64)}`) },
      false,
    ],
    [
      "a container as another user fails",
      { "live.yml": GOOD_LIVE.replace("--user 1001", "--user 10010") },
      false,
    ],
    [
      "the --user=1001 form passes",
      { "live.yml": GOOD_LIVE.replace("--user 1001", "--user=1001") },
      true,
    ],
    [
      "a spaced-out playwright install fails",
      {
        "ci.yml": GOOD_CI.replace(
          "- run: npm test",
          "- run: npx playwright   install chromium\n      - run: npm test",
        ),
      },
      false,
    ],
    [
      "npm run-script e2e outside the container fails",
      { "ci.yml": GOOD_CI.replace("- run: npm test", "- run: npm run-script e2e") },
      false,
    ],
    [
      "a container without the runner user fails",
      { "deploy.yml": GOOD_DEPLOY.replace("      options: --user 1001\n", "") },
      false,
    ],
    [
      "a playwright install step fails",
      {
        "ci.yml": GOOD_CI.replace(
          "- run: npm test",
          "- run: npx playwright install --with-deps chromium\n      - run: npm test",
        ),
      },
      false,
    ],
    [
      "a tag-only uses fails",
      { "ci.yml": GOOD_CI.replace(PINNED_CHECKOUT, "actions/checkout@v7") },
      false,
    ],
    [
      "a short commit SHA fails",
      { "ci.yml": GOOD_CI.replace(PINNED_CHECKOUT, "actions/checkout@0123456 # v7") },
      false,
    ],
    [
      "an uppercase commit SHA fails",
      { "ci.yml": GOOD_CI.replace(PINNED_CHECKOUT, PINNED_CHECKOUT.toUpperCase()) },
      false,
    ],
    [
      "a tag-only reusable workflow at job level fails",
      {
        "ci.yml": `${GOOD_CI}  shared:\n    uses: octo/flows/.github/workflows/x.yml@main\n`,
      },
      false,
    ],
    [
      "a pinned action in a sub-path and a local action pass",
      {
        "ci.yml": GOOD_CI.replace(
          "- run: npm test",
          `- uses: github/codeql-action/init@${"f".repeat(40)} # v4\n` +
            "      - uses: ./.github/actions/setup\n      - run: npm test",
        ),
      },
      true,
    ],
    [
      "a set with no uses at all fails the pin floor",
      { "ci.yml": GOOD_CI.replace(`      - uses: ${PINNED_CHECKOUT}\n`, "") },
      false,
    ],
    [
      "a job without timeout-minutes fails",
      { "live.yml": GOOD_LIVE.replace("    timeout-minutes: 4\n", "") },
      false,
    ],
    [
      "a zero timeout-minutes fails",
      { "ci.yml": GOOD_CI.replace("timeout-minutes: 3", "timeout-minutes: 0") },
      false,
    ],
    [
      "a reusable-workflow call job needs no timeout-minutes",
      {
        "ci.yml": `${GOOD_CI}  shared:\n    uses: octo/flows/.github/workflows/x.yml@${"e".repeat(40)}\n`,
      },
      true,
    ],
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
      const problems = checkWorkflows(dir, { playwrightVersion: "9.9.9" });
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
  // The real run prints how much it read, so a walk that read nothing is visible.
  const dir = mkdtempSync(join(tmpdir(), "check-workflows-"));
  try {
    writeFileSync(join(dir, "ci.yml"), GOOD_CI);
    writeFileSync(join(dir, "live.yml"), GOOD_LIVE);
    writeFileSync(join(dir, "deploy.yml"), `${GOOD_DEPLOY}      - uses: ${PINNED_CHECKOUT}\n`);
    const stats = {};
    checkWorkflows(dir, { playwrightVersion: "9.9.9", stats });
    const want = { files: 3, jobs: 3, uses: 2 };
    if (JSON.stringify(stats) === JSON.stringify(want)) {
      console.log("selftest ok: the scan counts files, jobs and uses: lines");
    } else {
      failed += 1;
      console.error(
        `selftest FAILED: scan counts ${JSON.stringify(stats)}, want ${JSON.stringify(want)}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return failed === 0;
}

if (process.argv.includes("--selftest")) {
  process.exit(selftest() ? 0 : 1);
} else
  runCheck("check-workflows", () => {
    const stats = {};
    const problems = checkWorkflows(".github/workflows", {
      playwrightVersion: lockedPlaywrightVersion(),
      stats,
    });
    console.log(
      `check-workflows: read ${stats.files} workflow files, ${stats.jobs} jobs, ${stats.uses} uses: lines.`,
    );
    if (problems.length > 0) {
      for (const p of problems) console.error(`check-workflows: ${p}`);
      return 1;
    }
    console.log(
      "check-workflows: deploy secrets reach only the main-branch deploy after green CI.",
    );
    console.log("check-workflows: every browser job runs in the locked Playwright image.");
    console.log("check-workflows: every action and reusable workflow is pinned by commit SHA.");
    console.log("check-workflows: every job has a timeout-minutes.");
  });

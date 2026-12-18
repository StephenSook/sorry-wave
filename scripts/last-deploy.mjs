// Prints the last deploy attempt on main as "<sha> <conclusion>", or "none" when the newest
// RUNS Deploy runs hold no attempt.
//
// An attempt is a Deploy run whose deploy step ran. Such a run may have pushed the backend and
// then failed before uploading the site (a Sentry upload did this on #82), so the live site's
// status.json can name an older release than the backend runs. scripts/deploy-paths.sh deploys
// whenever the last attempt did not succeed or is not the release status.json names.
//
// Reads GITHUB_TOKEN (needs actions: read), GITHUB_REPOSITORY and GITHUB_RUN_ID, which GitHub
// Actions sets. Exits non-zero when the API cannot be read; the caller then deploys.
// Usage: node scripts/last-deploy.mjs [--selftest]

import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The deploy step's name in .github/workflows/deploy.yml; the selftest checks they match. */
export const DEPLOY_STEP = "Deploy backend and site, then run the live smoke suite";
const RUNS = 30;

const RUNS_PATH = `/actions/workflows/deploy.yml/runs?branch=main&per_page=${RUNS}`;

/**
 * The newest attempt whose deploy step ran, in the newest run that has one. Every attempt of a
 * run counts (filter=all): a failed deploy re-run after main moved on is skipped, and its
 * failed first attempt must still count. A queued re-run's earlier attempts count too, and so
 * do this run's earlier attempts; only the attempt deciding now is left out. A step that ended
 * in any way but "skipped" counts, a cancelled one too: it may have pushed the backend.
 * @param {{ api: (path: string) => Promise<any>, currentRunId?: string,
 *   currentAttempt?: string }} args
 */
export async function lastAttempt({ api, currentRunId, currentAttempt }) {
  const { workflow_runs: runs } = await api(RUNS_PATH);
  for (const run of runs) {
    const data = await api(`/actions/runs/${run.id}/jobs?filter=all&per_page=100`);
    if (data.total_count > data.jobs.length) {
      throw new Error(`run ${run.id} has ${data.total_count} jobs, more than one page`);
    }
    let newest;
    for (const job of data.jobs) {
      const deciding =
        String(run.id) === String(currentRunId) &&
        String(job.run_attempt) === String(currentAttempt);
      const step = (job.steps ?? []).find((s) => s.name === DEPLOY_STEP);
      // A step not yet started, or skipped, is no attempt.
      if (deciding || step === undefined || step.conclusion === "skipped") continue;
      if (step.status !== "completed" && step.status !== "in_progress") continue;
      if (newest === undefined || job.run_attempt > newest.job.run_attempt) newest = { job, step };
    }
    if (newest !== undefined) {
      const { job, step } = newest;
      const ok = step.conclusion === "success" && job.conclusion === "success";
      return { sha: run.head_sha, conclusion: ok ? "success" : (job.conclusion ?? job.status) };
    }
  }
  return null;
}

async function main() {
  const {
    GITHUB_TOKEN: token,
    GITHUB_REPOSITORY: repo,
    GITHUB_RUN_ID: currentRunId,
    GITHUB_RUN_ATTEMPT: currentAttempt,
  } = process.env;
  if (!token || !repo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY must be set");
  const api = async (path) => {
    const response = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
    return response.json();
  };
  const found = await lastAttempt({ api, currentRunId, currentAttempt });
  console.log(found === null ? "none" : `${found.sha} ${found.conclusion}`);
}

/**
 * A stand-in for the Actions API. Like GitHub's, its jobs list holds only the latest attempt of
 * a run unless the path asks for filter=all.
 */
function stubApi(runs, jobsByRun) {
  return async (path) => {
    if (path === RUNS_PATH) return { total_count: runs.length, workflow_runs: runs };
    const m = /^\/actions\/runs\/(\d+)\/jobs(?:\?(.*))?$/.exec(path);
    if (m === null) throw new Error(`the stub does not know ${path}`);
    const all = jobsByRun[m[1]] ?? [];
    const latest = Math.max(0, ...all.map((j) => j.run_attempt));
    const jobs =
      new URLSearchParams(m[2] ?? "").get("filter") === "all"
        ? all
        : all.filter((j) => j.run_attempt === latest);
    return { total_count: jobs.length, jobs };
  };
}

async function selftest() {
  // A job of one attempt; `deploy` is the deploy step's conclusion, or its status before it ends.
  const job = (attempt, conclusion, deploy) => ({
    run_attempt: attempt,
    status: conclusion === null ? "in_progress" : "completed",
    conclusion,
    steps:
      deploy === undefined
        ? []
        : [
            { name: "checkout", status: "completed", conclusion: "success" },
            deploy === "pending" || deploy === "in_progress"
              ? { name: DEPLOY_STEP, status: deploy, conclusion: null }
              : { name: DEPLOY_STEP, status: "completed", conclusion: deploy },
          ],
  });
  const jobs = {
    1: [job(1, "success", "skipped")], // newer commit on main, or nothing deployable
    2: [job(1, "failure", "failure")], // a deploy that failed after it started
    3: [job(1, "success", "success")],
    4: [job(1, "cancelled", "cancelled")], // stopped at the time limit mid-deploy
    5: [job(1, "failure", "success")], // deployed, then the release check failed
    6: [job(1, "cancelled")], // cancelled while queued: no steps
    7: [job(1, "failure", "failure"), job(2, "success", "skipped")], // failed, then a skipped rerun
    8: [job(1, "failure", "failure"), job(2, null)], // failed, and a rerun waits in the queue
    9: [job(1, "failure", "failure"), job(2, null, "pending")], // run 9 attempt 2 is deciding now
    10: [job(1, "failure", "failure"), job(2, "success", "success")], // a rerun that deployed
    11: [job(1, null, "pending")], // run 11 attempt 1 is deciding now
  };
  const run = (id, status = "completed") => ({ id, status, head_sha: `sha${id}` });
  const cases = [
    ["skips runs that never deployed", [run(1), run(2)], [], "sha2 failure"],
    ["a success", [run(1), run(3)], [], "sha3 success"],
    ["a cancelled deploy", [run(4), run(3)], [], "sha4 cancelled"],
    ["a failed release check after the deploy step", [run(5)], [], "sha5 failure"],
    ["skips a run cancelled while queued", [run(6), run(3)], [], "sha3 success"],
    ["none when no run deployed", [run(1), run(6)], [], "none"],
    ["a failed attempt, then a skipped rerun of it", [run(7), run(3)], [], "sha7 failure"],
    [
      "a failed attempt whose rerun is still queued",
      [run(8, "queued"), run(3)],
      [],
      "sha8 failure",
    ],
    [
      "a failed earlier attempt of the deciding run",
      [run(9, "in_progress"), run(3)],
      ["9", "2"],
      "sha9 failure",
    ],
    ["the newest attempt of a run decides", [run(10), run(3)], [], "sha10 success"],
    [
      "the deciding attempt itself is left out",
      [run(11, "in_progress"), run(3)],
      ["11", "1"],
      "sha3 success",
    ],
  ];
  let fails = 0;
  // A renamed deploy step would make every run look like it never deployed, so every merge
  // would deploy and the saving would be gone without a sound.
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/deploy.yml", import.meta.url)),
    "utf8",
  );
  const named = workflow.split("\n").filter((line) => line.trim() === `- name: ${DEPLOY_STEP}`);
  if (named.length === 1) console.log("ok: deploy.yml names the deploy step once");
  else {
    console.error(`FAIL: deploy.yml names "${DEPLOY_STEP}" ${named.length} times, not once`);
    fails++;
  }
  for (const [label, runs, [currentRunId, currentAttempt], want] of cases) {
    const found = await lastAttempt({ api: stubApi(runs, jobs), currentRunId, currentAttempt });
    const got = found === null ? "none" : `${found.sha} ${found.conclusion}`;
    if (got === want) console.log(`ok: ${label}`);
    else {
      console.error(`FAIL: ${label}: want ${want}, got ${got}`);
      fails++;
    }
  }
  if (fails > 0) throw new Error(`last-deploy selftest: ${fails} failed`);
  console.log(`last-deploy selftest: all ${cases.length + 1} passed`);
}

// Runs only as the entry script. pathToFileURL encodes the path as import.meta.url does (a space
// becomes %20), so a path with a space still matches.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  (process.argv.includes("--selftest") ? selftest() : main()).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

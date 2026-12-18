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

/**
 * The newest completed run, other than this one, whose deploy step ran. A step that ended in
 * any way but "skipped" counts, a cancelled one too: it may have pushed the backend.
 * @param {{ runs: Array<{ id: number, status: string, head_sha: string }>,
 *   jobsOf: (id: number) => Promise<Array<{ conclusion: string | null,
 *   steps?: Array<{ name: string, conclusion: string | null }> }>>, currentRunId?: string }} args
 */
export async function lastAttempt({ runs, jobsOf, currentRunId }) {
  for (const run of runs) {
    if (String(run.id) === String(currentRunId) || run.status !== "completed") continue;
    for (const job of await jobsOf(run.id)) {
      const step = (job.steps ?? []).find((s) => s.name === DEPLOY_STEP);
      if (step !== undefined && step.conclusion !== "skipped") {
        const ok = step.conclusion === "success" && job.conclusion === "success";
        return { sha: run.head_sha, conclusion: ok ? "success" : (job.conclusion ?? "unknown") };
      }
    }
  }
  return null;
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId } = process.env;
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
  const { workflow_runs: runs } = await api(
    `/actions/workflows/deploy.yml/runs?branch=main&per_page=${RUNS}`,
  );
  const found = await lastAttempt({
    runs,
    currentRunId: runId,
    jobsOf: async (id) => (await api(`/actions/runs/${id}/jobs`)).jobs,
  });
  console.log(found === null ? "none" : `${found.sha} ${found.conclusion}`);
}

async function selftest() {
  const step = (conclusion) => ({ name: DEPLOY_STEP, conclusion });
  const job = (conclusion, s) => ({ conclusion, steps: [{ name: "checkout" }, s] });
  const jobs = {
    1: [job("success", step("skipped"))], // newer commit on main, or nothing deployable
    2: [job("failure", step("failure"))], // a deploy that failed after it started
    3: [job("success", step("success"))],
    4: [job("cancelled", step("cancelled"))], // stopped at the time limit mid-deploy
    5: [job("failure", step("success"))], // deployed, then the release check failed
    6: [{ conclusion: "cancelled", steps: [] }], // cancelled while queued
  };
  const run = (id, status = "completed") => ({ id, status, head_sha: `sha${id}` });
  const jobsOf = async (id) => jobs[id];
  const cases = [
    ["skips runs that never deployed", [run(1), run(2)], undefined, "sha2 failure"],
    ["a success", [run(1), run(3)], undefined, "sha3 success"],
    ["a cancelled deploy", [run(4), run(3)], undefined, "sha4 cancelled"],
    ["a failed release check after the deploy step", [run(5)], undefined, "sha5 failure"],
    [
      "skips this run and runs not completed",
      [run(9, "in_progress"), run(2), run(3)],
      "2",
      "sha3 success",
    ],
    ["skips a run cancelled while queued", [run(6), run(3)], undefined, "sha3 success"],
    ["none when no run deployed", [run(1), run(6)], undefined, "none"],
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
  for (const [label, runs, currentRunId, want] of cases) {
    const found = await lastAttempt({ runs, jobsOf, currentRunId });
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

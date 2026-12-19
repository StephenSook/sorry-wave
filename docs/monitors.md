# Monitors

Judging runs to 2027-01-22. Everything below watches the deployed site through that date.
Nothing keeps the site awake on purpose: every check below is a real request a visitor could
make.

## What runs

| Monitor                | Cadence                        | What it proves                                                                                                                                                                                                                                                       | Where                                         |
| ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Live suite, per deploy | every deploy                   | The deployed site passes the live suite without its timed, repeat and weekly checks: every kind of page renders (never the 404 page), a judge room's screen renders and its page writes nothing, the typed path lands, `/api/health` answers, `/status.json` answers | `scripts/deploy.sh`                           |
| Live suite, daily      | 13:17 UTC                      | The whole suite but the weekly check, on the site as a visitor finds it, from the commit the site serves (its `/status.json`), so a merge that has not deployed raises no alarm; a commit that is not on main fails the run and never runs                           | `.github/workflows/live.yml`                  |
| Funding check, weekly  | Mondays 14:29 UTC              | One paid model check through the site's own route returns a checked street and moves the day's spend counter, so the AssemblyAI account behind voice is still funded. No key is in CI.                                                                               | `e2e-live/funding.spec.ts` (`@weekly`)        |
| Sentry uptime          | every 5 minutes                | `/api/health` answers                                                                                                                                                                                                                                                | Sentry monitor "Sorry Wave live health"       |
| Sentry cron            | every 10 minutes, 5 min margin | The clerk sweep ran                                                                                                                                                                                                                                                  | `convex/sentryCron.ts`, monitor `clerk-sweep` |
| Local probe, weekdays  | 07:30 local time               | Read-only: `/api/health`, `/status.json`, every corner's counts route and the crash report, from outside GitHub                                                                                                                                                      | a local scheduler on the builder's Mac        |

The typed path saves one account a run, in the judge room with "Show it on the public corner"
unticked, so it never counts on a public corner. It first checks the page talks to the
deployment under test, then removes the account with the page's own device key, even when an
assertion fails: the account is marked removed and its words deleted, and the room and the
removed row stay. A plain `npm run e2e:live` leaves the paid weekly check out; it runs only with
`SW_WEEKLY=1`.

**Proven red.** `gh workflow run live.yml -f live_url=https://no-such-deployment-123.convex.site`
must fail. Run locally against that URL, the typed, funding and smoke specs failed 12 of 12, and
the local probe failed all 7 of its checks.

**Retirement.** Scheduled runs of `live.yml` stop testing after 2027-01-23 and say so in the run
summary. A manual run still tests.

**Convex usage.** No Convex API reads a deployment's usage. Usage limits with warning thresholds,
set on the dashboard, email the team when crossed. `npx convex insights --prod` lists conflicts and
resource-limit issues from the last 72 hours.

## Freshness of what judges read

Every status a judge sees, how long it stays true, and what keeps it true.

| What the judge reads                                                  | Where                                    | Stays true for                                                                                                                                                      | Kept true by                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The deployed commit                                                   | `/status.json`                           | until the next merge to main                                                                                                                                        | the Deploy workflow, which checks the served assets carry the SHA                                                                                                                                                       |
| Site and backend up                                                   | every page, `/api/health`                | continuous                                                                                                                                                          | Sentry uptime, the live suite, the local probe                                                                                                                                                                          |
| Each corner page, not the 404 page                                    | `/c/<corner>`, `/c/<corner>/stories`     | until the next deploy                                                                                                                                               | the live suite on every deploy and daily                                                                                                                                                                                |
| Crash records per corner: count, date window, SHA-256, retrieved date | `/proof`, `/api/corners/<corner>/counts` | Chicago and New York: the daily refresh adds new records and the page says when it last checked (fresh within 48 hours); Georgia: a fixed snapshot, updated by hand | `recordsRefresh:run` daily at 10:37 UTC (Sentry monitor `corner-records-refresh`), and `npm run seed:prod` by hand; the live suite checks Georgia against its manifest, the local probe checks every corner has records |
| Kernel parity                                                         | `/proof`                                 | computed when the page is read                                                                                                                                      | nothing needed                                                                                                                                                                                                          |
| Set B results for the grammar and the model street check              | `/proof`                                 | fixed result files that change only with the code                                                                                                                   | CI (`npm run evals -- --check`, `npm run evals:gateway -- --check`)                                                                                                                                                     |
| Speed per step                                                        | `/proof`                                 | the most recent tries, with their count shown                                                                                                                       | visitors' own browsers                                                                                                                                                                                                  |
| Voice spend                                                           | `/proof`                                 | the current one-day window, computed when read                                                                                                                      | nothing needed; the weekly funding check moves it                                                                                                                                                                       |
| Whether the model check runs                                          | `/proof`, `/about#words`                 | read from the deployment's switch on every view                                                                                                                     | `SW_GATEWAY`; the weekly funding check fails when it is off                                                                                                                                                             |
| Clerk activity                                                        | `/proof#clerk`                           | the clerk sweep, every 10 minutes                                                                                                                                   | the Convex cron `clerk sweep`, watched by the Sentry cron monitor                                                                                                                                                       |

No status has a window that lapses without something refreshing or checking it inside that window.

# Hackathon log

- **Project:** Sorry Wave
- **Event:** Build Break
- **What it does:** a student says what happened at a corner where they nearly got hit; the story lands on the real corner beside every crash on record and every neighbor story
- **Live app:** https://moonlit-salmon-276.convex.site
- **Repo:** https://github.com/StephenSook/sorry-wave (public)
- **Frontend:** Convex static hosting (@convex-dev/static-hosting), production deployment
- **Convex deployment:** production moonlit-salmon-276, development whimsical-owl-605 (project sorry-wave)
- **Components:** @convex-dev/static-hosting
- **Partner stack:** convex, sentry, entire
- **Convex features:** schema, indexes, queries, mutations, actions, HTTP actions, crons (none scheduled yet), realtime queries, registered component
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-15T19:27:23Z
- **Last updated:** 2026-12-16T07:50:09Z

## Partner evidence

- **Convex:** schema, a public query, an internal mutation and action, a `GET /health` HTTP action served under `/api`, an empty crons file; the site itself is served by the static-hosting component on the production deployment (`convex/schema.ts`, `convex/health.ts`, `convex/http.ts`, `convex/crons.ts`, `convex/convex.config.ts`, `src/App.tsx`, `scripts/deploy.sh`)
- **Sentry:** browser SDK with an error boundary and React 19 error hooks, on in production builds (`src/sentry.ts`, `src/main.tsx`, `.env.production`); release set to the commit SHA, hidden source maps uploaded and then removed before upload to hosting (`scripts/deploy.sh`, `scripts/sentry-sourcemaps.sh`); an uptime monitor checks `/api/health`
- **Entire:** coding sessions are recorded as checkpoints in a separate private repository; public commits carry an `Entire-Checkpoint` id (`.entire/settings.json`)

## Log

### 2026-12-16 - crash history
Added a WebGL2 time view below the corner drawing. The floor uses the corner's road lines. Crashes rise to their dates. Records without a placed movement stay dots. The table and month slider use the same dates as the view. The live query now includes the newest published public movement, without story text.

### 2026-12-16 - rooms, accounts and a second screen
A phone opens a room for a corner, and only a hash of its device key is stored. The second screen shows the live words scrubbed; they are cleared soon after the last one, at once on stop, cancel or save, and when the room expires, and the public room view carries no exact time. An account is read by the server's own parser, placed by the kernel and kept to the month. It reaches the public corner only with the person's consent, and over a shared cap it is held instead. Its scrubbed words are kept only if the person says so, and their edit may only remove whole words. The kernel gives the same answer in the browser and on the server (`convex/rooms.ts`, `convex/accounts.ts`, `convex/limits.ts`, `convex/proof.test.ts`, `e2e/kernel-parity.spec.ts`, `SECURITY.md`).

### 2026-12-16 - Georgia dots behind a switch (M1)
Georgia crash rows can now be seeded into production without entering the repo. `npm run seed:prod -- --deployment NAME` seeds the four corners from the committed NYC and Chicago snapshots and the private Georgia copy. It needs a production deploy key for exactly that deployment and never prints any part of it, refuses before any call when a private file is missing, when the private file count differs from the Georgia manifests, or when any sha256, row count or row check fails, prints counts only, and with `--dry-run` sends nothing (`scripts/seed-prod.mjs`, `scripts/seed-core.mjs`, `data/seed-prod.test.ts`). The backend hands Georgia rows to the page only while the deployment's `SW_GDOT_PUBLIC` is exactly `1`; with any other value, or none, only their count leaves the server. A row that does leave carries just its point, its date and GDOT's own collision type, and a display label table turns that type into plain words without changing the stored value (`convex/corners.ts`, `src/corner/collisionLabel.ts`). The Georgia credit, "Source: Georgia DOT GeoPI crash data, snapshot" plus a date, takes that date from the manifest's retrieval time (`data/attribution.ts`). Fixed the data README's claim that NYC rows before 2016 have no pre-crash action: 245 of those 538 vehicle rows have one, and none has a travel direction (`data/nyc-era.test.ts`).
First commit: f2b0270 on 2026-12-15.

### 2026-12-16 - the live site says which commit it serves
The build writes `dist/status.json` with `sha` (from `VITE_SENTRY_RELEASE`, the same value the bundle carries as its Sentry release, which `scripts/deploy.sh` sets to `git rev-parse HEAD`) and `builtAt`. A local build has no release, so its sha is null; a release that is not a full 40-character SHA fails the build. Static hosting serves the file with `max-age=0`. After each deploy, `scripts/check-live-status.sh` fails the workflow unless the live `/status.json` names the commit CI tested, retrying 12 times 5 seconds apart. `check-bundle.mjs` checks the file's shape after every CI build, and the daily live suite checks it is served, uncached, with a full SHA. Proven locally on real builds and on a local server (a stale sha, a missing file and a year-long cache each fail; a file that changes on the third retry passes); the deployed site has not served it yet, so the first deploy is its first live run.

### 2026-12-16 - every job has a timeout
All 13 jobs now set `timeout-minutes`, about 4 times the measured run time from the last 4 green runs, rounded up, with a floor of 3: end-to-end 5, deploy 4, live smoke 4, every other job 3. Without it a hung job could run for GitHub's default 6 hours. `scripts/check-workflows.mjs` fails when a job has no positive `timeout-minutes`, except a job that only calls a reusable workflow, where GitHub does not allow the key (3 new selftest cases; each of 3 rule mutations is caught by its own case; before the timeouts were added the real run failed on all 13 jobs, and a job with its timeout removed fails it again).

### 2026-12-16 - the About text and package description are claims too
The vendor check now also reads the `package.json` description and the repository's GitHub About text. CI reads the About text with `gh repo view` into a file and passes it as `--about-file`; a failed read fails the step. A local run without the flag prints that the About text was not checked, and a missing file or a flag with no path fails (8 new selftest cases; each of 4 rule mutations is caught by its own case; a vendor name planted in the About text and one planted in `README.md` each fail the real run).

### 2026-12-16 - every action pinned by commit SHA
All 23 `uses:` lines in the three workflows now name a full commit SHA with the tag kept as a comment (`actions/checkout`, `actions/setup-node` and `actions/upload-artifact` at v7, `gitleaks/gitleaks-action` at v3), each resolved through the GitHub API and confirmed to exist, so a moved tag cannot change what CI runs. `scripts/check-workflows.mjs` now fails on any `uses:`, in a step or at job level, that is not a local `./` path or `owner/repo[/path]@` 40 lowercase hex characters, and fails when it finds no `uses:` at all (6 new selftest cases; each of 7 rule mutations is caught by its own case, and a short SHA planted in `live.yml` fails the real run).

### 2026-12-16 - every vendor a page names is called by the code
`scripts/check-claims.mjs` now also reads every judge-facing surface (`README.md`, this file, `docs/`, `index.html` and the app's `.tsx` copy) for 32 vendor and model names, matched without case and only as whole words, and fails when a name has no import, API host, CLI call or model id in `src/`, `convex/`, `kernel/` or `scripts/deploy.sh`. A mention that is not a product claim needs a written exception naming its file, an exact phrase and a reason; the 10 exceptions today cover the dev tool that records coding sessions and the five vendors the README lists as considered and not used. The check also fails when it scans fewer than 4 surfaces or finds no name at all (7 planted violations in the selftest; each of 11 rule mutations is caught by its own case, and 2 violations planted in real files fail the real run).
### 2026-12-16 - words to arrow (M1)
The near-miss grammar reads a spoken account into word-level facts: the turn, the streets said and their roles, the seat, the signal (`convex/parse/grammar.ts`, `convex/parse/corners.ts`). It never decides legs: the geometry kernel alone snaps each named approach to its exit and draws the arrow (`src/kernel/place.ts`), so the words and the drawing cannot disagree. 228 generated-speech transcripts from 19 stock voices (macOS, ElevenLabs, Cartesia and Deepgram; half with street noise; transcribed by AssemblyAI streaming; labelled generated speech, not human) all read the right movement and land on hand-checked legs (`fixtures/speech/`, `kernel/place.test.ts`). A scrub removes names, plates, phone numbers, times, blame words and car models before anything is kept (`convex/parse/scrub.ts`). AssemblyAI: a Convex action mints streaming-only tokens behind per-device, site-wide and daily caps with a pause switch (`convex/speech.ts`, `convex/limits.ts`); the browser opens the mic first so a refused mic costs nothing, keeps audio spoken while the socket connects, and always sends Terminate (`src/speech/stream.ts`).

### 2026-12-16 - browsers from the Playwright image
The end-to-end, live smoke and deploy jobs now run in the official Playwright image, pinned to the locked Playwright version (1.66.0) and to one image digest, so no apt step runs in CI. A Microsoft apt mirror answering 403 had failed a green tree on main inside `playwright install --with-deps`. `scripts/check-workflows.mjs` now fails when a browser job leaves the image, when the tag drifts from `package-lock.json`, when the digest is missing, malformed or differs between jobs, when the container runs as any user but 1001, or when any step runs `playwright install`, however it is spaced (10 planted violations in the selftest, each caught by its own guard under mutation, and 2 planted in the real files).

### 2026-12-16 - deploy on merge
A merge to main now deploys itself: after the CI workflow passes on a push to main, `.github/workflows/deploy.yml` pushes the backend, uploads the site, runs the live smoke suite, then checks that the live script carries the merged commit as its Sentry release. The two deploy secrets live in a GitHub environment that only main can use, and `scripts/check-workflows.mjs` fails CI if any pull request path, any other workflow or any other branch could reach them (10 planted violations, each caught).

### 2026-12-16 - CI guards and live smoke (M0)
Added a pre-publish guard that fails on private planning files, real env files, Georgia DOT rows and credential-shaped strings, and that fails when it walks too few files (`scripts/check-public.sh`). Added guards for dashes, claimed partners and env names, banned call paths and the bundle budget, each with a selftest that plants a violation first (`scripts/check-*.mjs`, `scripts/check-*.sh`, `.github/workflows/ci.yml`). Asset names now end in `-0` so static hosting caches every hashed file for a year (`vite.config.ts`). The live smoke suite checks the title, health route, the one-year cache on hashed files and no cache on the page, that source maps are not served, and zero console errors at 390 and 1360 px (`e2e-live/smoke.spec.ts`, `.github/workflows/live.yml`). Added `AGENTS.md` and `SECURITY.md`.

### 2026-12-16 - setup (M0)
Renamed the starter to Sorry Wave (`package.json`, `index.html`, `src/App.tsx`). Entire session capture enabled with checkpoints sent to a separate private repo (`.entire/settings.json`). Public GitHub repo created with CI (lint, format, typecheck, unit with convex-test, build, e2e, gitleaks, no AI co-author lines). Fixed a CI race: e2e now waits for `/api/health`, which exists only after functions are pushed (`playwright.config.ts`). Deployed backend and site to Convex production; `npm run e2e:live` passes 3 of 3 on the live URL and fails 2 of 3 against a deployment with no site (control). Sentry: project sorry-wave, release = commit SHA, hidden source maps uploaded then removed from `dist/` (`scripts/deploy.sh`), uptime monitor on `/api/health`.

### 2026-12-15 - working tree
Created the blank starter, with no product idea yet. The home page shows live backend status from the `health.status` query (`src/App.tsx`, `convex/health.ts`). Vite, React 19, TypeScript and Tailwind CSS v4 on the front end. Convex runs as an anonymous local backend in development; nothing is deployed. Sentry is wired but off until a DSN is set (`src/sentry.ts`). Tests: Vitest with convex-test and Testing Library, plus one Playwright smoke test against the local backend (`convex/health.test.ts`, `src/App.test.tsx`, `e2e/home.spec.ts`).

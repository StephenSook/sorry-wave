# Hackathon log

- **Project:** Sorry Wave
- **Event:** Build Break
- **What it does:** a person says what happened at a corner where they nearly got hit; the story lands on the real corner beside the crash records within 40 m in our snapshot and the count of near-miss reports people published there
- **Live app:** https://moonlit-salmon-276.convex.site
- **Repo:** https://github.com/StephenSook/sorry-wave
- **Frontend:** Convex static hosting
- **Convex deployment:** https://moonlit-salmon-276.convex.cloud
- **Components:** @convex-dev/static-hosting, @convex-dev/rate-limiter, @photon-ai/convex, @convex-dev/geospatial, @convex-dev/presence
- **Partner stack:** convex, workos, photon, mastra, assemblyai, entire, sentry
- **Convex features:** schema, tables, indexes, queries, mutations, actions, HTTP actions, crons, scheduled functions, realtime queries, paginated queries, registered components
- **Auth:** none
- **AI models:** assemblyai-stt-3-7-realtime, assemblyai-stt-3-7, gemini-2.5-flash-lite
- **Started:** 2026-12-16T04:07:51Z
- **Last updated:** 2026-12-21T03:26:16Z

## Partner evidence

- **Convex:** database, functions, realtime updates, scheduling and hosting for the site, and the same functions behind the native iOS and Android apps (`convex/schema.ts`, `convex/corners.ts`, `convex/rooms.ts`, `convex/accounts.ts`, `convex/clerk.ts`, `convex/http.ts`, `convex/crons.ts`, `convex/limits.ts`, `convex/convex.config.ts`, `src/components/CornerLoop.tsx`, `ios/SorryWave/ConvexStore.swift`, `android/app/src/main/java/com/stephensookra/sorrywave/ConvexRepository.kt`, `scripts/deploy.sh`)
- **WorkOS:** Agent Auth for the corner clerk: each run mints its own agent token, WorkOS checks its permissions and the run writes WorkOS audit log events, in the WorkOS staging (test) environment (`convex/clerk.ts`, `convex/clerkData.ts`, `src/routes/pages/ProofPage.tsx`)
- **Photon:** Text it instead: a person tells a story over iMessage, by text or voice note, and confirms it with YES (`convex/photonSeats.ts`, `convex/photonWebhook.ts`, `convex/photonData.ts`, `convex/photonTurn.ts`, `convex/photonVoice.ts`)
- **Mastra:** a daily workflow scores our street and movement reading over generated speech, shown on /proof (`convex/mastraEvalRun.ts`, `convex/mastraEvals.ts`, `convex/mastraStorage.ts`, `convex/crons.ts`, `src/routes/pages/ProofPage.tsx`)
- **AssemblyAI:** streaming speech-to-text for a spoken story, pre-recorded speech-to-text for a texted voice note, and a street suggestion through the LLM Gateway (`convex/photonVoice.ts`, `convex/speech.ts`, `convex/limits.ts`, `src/speech/stream.ts`, `src/speech/turns.ts`, `convex/gateway.ts`, `convex/parse/gatewayCheck.ts`, `scripts/evals/run_gateway.ts`, `src/routes/pages/ProofPage.tsx`, `src/components/LoopPanel.tsx`)
- **Entire:** build tooling: coding sessions are recorded as checkpoints in a separate private repository; public commits carry an `Entire-Checkpoint` id (`.entire/settings.json`)
- **Sentry:** browser errors, releases with source maps, an uptime monitor and a cron monitor on the clerk sweep (`src/sentry.ts`, `src/main.tsx`, `.env.production`, `scripts/deploy.sh`, `scripts/sentry-sourcemaps.sh`, `convex/sentryCron.ts`, `convex/crons.ts`)

## Log

### 2026-12-16 - 2fcf4a0

Set up the app and the guards around it, then built the first loop: the words someone says become an arrow on the real corner, a phone opens a room, and a second screen follows it live (`convex/parse/grammar.ts`, `src/kernel/place.ts`, `convex/rooms.ts`, `convex/accounts.ts`, `convex/speech.ts`). Convex features: schema, indexes, queries, mutations, actions, HTTP actions, realtime queries, static hosting component, rate limiter component.

#### The blank starter (written 2026-12-15)

Created the blank starter, with no product idea yet. The home page shows live backend status from the `health.status` query (`src/App.tsx`, `convex/health.ts`). Vite, React 19, TypeScript and Tailwind CSS v4 on the front end. Convex runs as an anonymous local backend in development; nothing is deployed. Sentry is wired but off until a DSN is set (`src/sentry.ts`). Tests: Vitest with convex-test and Testing Library, plus one Playwright smoke test against the local backend (`convex/health.test.ts`, `src/App.test.tsx`, `e2e/home.spec.ts`).

#### Setup (M0)

Renamed the starter to Sorry Wave (`package.json`, `index.html`, `src/App.tsx`). Entire session capture enabled with checkpoints sent to a separate private repo (`.entire/settings.json`). Public GitHub repo created with CI (lint, format, typecheck, unit with convex-test, build, e2e, gitleaks, no AI co-author lines). Fixed a CI race: e2e now waits for `/api/health`, which exists only after functions are pushed (`playwright.config.ts`). Deployed backend and site to Convex production; `npm run e2e:live` passes 3 of 3 on the live URL and fails 2 of 3 against a deployment with no site (control). Sentry: project sorry-wave, release = commit SHA, hidden source maps uploaded then removed from `dist/` (`scripts/deploy.sh`), uptime monitor on `/api/health`.

#### CI guards and live smoke (M0)

Added a pre-publish guard that fails on private planning files, real env files, Georgia DOT rows and credential-shaped strings, and that fails when it walks too few files (`scripts/check-public.sh`). Added guards for dashes, claimed partners and env names, banned call paths and the bundle budget, each with a selftest that plants a violation first (`scripts/check-*.mjs`, `scripts/check-*.sh`, `.github/workflows/ci.yml`). Asset names now end in `-0` so static hosting caches every hashed file for a year (`vite.config.ts`). The live smoke suite checks the title, health route, the one-year cache on hashed files and no cache on the page, that source maps are not served, and zero console errors at 390 and 1360 px (`e2e-live/smoke.spec.ts`, `.github/workflows/live.yml`). Added `AGENTS.md` and `SECURITY.md`.

#### Deploy on merge

A merge to main now deploys itself: after the CI workflow passes on a push to main, `.github/workflows/deploy.yml` pushes the backend, uploads the site, runs the live smoke suite, then checks that the live script carries the merged commit as its Sentry release. The two deploy secrets live in a GitHub environment that only main can use, and `scripts/check-workflows.mjs` fails CI if any pull request path, any other workflow or any other branch could reach them (10 planted violations, each caught).

#### Browsers from the Playwright image

The end-to-end, live smoke and deploy jobs now run in the official Playwright image, pinned to the locked Playwright version (1.66.0) and to one image digest, so no apt step runs in CI. A Microsoft apt mirror answering 403 had failed a green tree on main inside `playwright install --with-deps`. `scripts/check-workflows.mjs` now fails when a browser job leaves the image, when the tag drifts from `package-lock.json`, when the digest is missing, malformed or differs between jobs, when the container runs as any user but 1001, or when any step runs `playwright install`, however it is spaced (10 planted violations in the selftest, each caught by its own guard under mutation, and 2 planted in the real files).

#### Words to arrow (M1)

The near-miss grammar reads a spoken account into word-level facts: the turn, the streets said and their roles, the seat, the signal (`convex/parse/grammar.ts`, `convex/parse/corners.ts`). It never decides legs: the geometry kernel alone snaps each named approach to its exit and draws the arrow (`src/kernel/place.ts`), so the words and the drawing cannot disagree. 228 generated-speech transcripts from 19 stock voices (macOS, ElevenLabs, Cartesia and Deepgram; half with street noise; transcribed by AssemblyAI streaming; labelled generated speech, not human) all read the right movement and land on hand-checked legs (`fixtures/speech/`, `kernel/place.test.ts`). A scrub removes the names it can spot by pattern, plates, phone numbers, times, blame words and car models before anything is kept (`convex/parse/scrub.ts`). AssemblyAI: a Convex action mints streaming-only tokens behind per-device, site-wide and daily caps with a pause switch (`convex/speech.ts`, `convex/limits.ts`); the browser opens the mic first so a refused mic costs nothing, keeps audio spoken while the socket connects, and always sends Terminate (`src/speech/stream.ts`).

#### Every vendor a page names is called by the code

`scripts/check-claims.mjs` now also reads every judge-facing surface (`README.md`, this file, `docs/`, `index.html` and the app's `.tsx` copy) for 32 vendor and model names, matched without case and only as whole words, and fails when a name has no import, API host, CLI call or model id in `src/`, `convex/`, `kernel/` or `scripts/deploy.sh`. A mention that is not a product claim needs a written exception naming its file, an exact phrase and a reason; the 10 exceptions today cover the dev tool that records coding sessions and the five vendors the README lists as considered and not used. The check also fails when it scans fewer than 4 surfaces or finds no name at all (7 planted violations in the selftest; each of 11 rule mutations is caught by its own case, and 2 violations planted in real files fail the real run).

#### Every action pinned by commit SHA

All 23 `uses:` lines in the three workflows now name a full commit SHA with the tag kept as a comment (`actions/checkout`, `actions/setup-node` and `actions/upload-artifact` at v7, `gitleaks/gitleaks-action` at v3), each resolved through the GitHub API and confirmed to exist, so a moved tag cannot change what CI runs. `scripts/check-workflows.mjs` now fails on any `uses:`, in a step or at job level, that is not a local `./` path or `owner/repo[/path]@` 40 lowercase hex characters, and fails when it finds no `uses:` at all (6 new selftest cases; each of 7 rule mutations is caught by its own case, and a short SHA planted in `live.yml` fails the real run).

#### The About text and package description are claims too

The vendor check now also reads the `package.json` description and the repository's GitHub About text. CI reads the About text with `gh repo view` into a file and passes it as `--about-file`; a failed read fails the step. A local run without the flag prints that the About text was not checked, and a missing file or a flag with no path fails (8 new selftest cases; each of 4 rule mutations is caught by its own case; a vendor name planted in the About text and one planted in `README.md` each fail the real run).

#### Every job has a timeout

All 13 jobs now set `timeout-minutes`, about 4 times the measured run time from the last 4 green runs, rounded up, with a floor of 3: end-to-end 5, deploy 4, live smoke 4, every other job 3. Without it a hung job could run for GitHub's default 6 hours. `scripts/check-workflows.mjs` fails when a job has no positive `timeout-minutes`, except a job that only calls a reusable workflow, where GitHub does not allow the key (3 new selftest cases; each of 3 rule mutations is caught by its own case; before the timeouts were added the real run failed on all 13 jobs, and a job with its timeout removed fails it again).

#### The live site says which commit it serves

The build writes `dist/status.json` with `sha` (from `VITE_SENTRY_RELEASE`, the same value the bundle carries as its Sentry release, which `scripts/deploy.sh` sets to `git rev-parse HEAD`) and `builtAt`. A local build has no release, so its sha is null; a release that is not a full 40-character SHA fails the build. Static hosting serves the file with `max-age=0`. After each deploy, `scripts/check-live-status.sh` fails the workflow unless the live `/status.json` names the commit CI tested, retrying 12 times 5 seconds apart. `check-bundle.mjs` checks the file's shape after every CI build, and the daily live suite checks it is served, uncached, with a full SHA. Proven locally on real builds and on a local server (a stale sha, a missing file and a year-long cache each fail; a file that changes on the third retry passes); the deployed site has not served it yet, so the first deploy is its first live run.

#### Georgia dots behind a switch (M1)

Georgia crash rows can now be seeded into production without entering the repo. `npm run seed:prod -- --deployment NAME` seeds the four corners from the committed NYC and Chicago snapshots and the private Georgia copy. It needs a production deploy key for exactly that deployment and never prints any part of it, refuses before any call when a private file is missing, when the private file count differs from the Georgia manifests, or when any sha256, row count or row check fails, prints counts only, and with `--dry-run` sends nothing (`scripts/seed-prod.mjs`, `scripts/seed-core.mjs`, `data/seed-prod.test.ts`). The backend hands Georgia rows to the page only while the deployment's `SW_GDOT_PUBLIC` is exactly `1`; with any other value, or none, only their count leaves the server. A row that does leave carries just its point, its date and GDOT's own collision type, and a display label table turns that type into plain words without changing the stored value (`convex/corners.ts`, `src/corner/collisionLabel.ts`). The Georgia credit, "Source: Georgia DOT GeoPI crash data, snapshot" plus a date, takes that date from the manifest's retrieval time (`data/attribution.ts`). Fixed the data README's claim that NYC rows before 2016 have no pre-crash action: 245 of those 538 vehicle rows have one, and none has a travel direction (`data/nyc-era.test.ts`).
First commit: f2b0270 on 2026-12-15.

#### Rooms, accounts and a second screen

A phone opens a room for a corner, and only a hash of its device key is stored. The second screen shows the live words scrubbed; they are cleared soon after the last one, at once on stop, cancel or save, and when the room expires, and the public room view carries no exact time. An account is read by the server's own parser, placed by the kernel and kept to the month. It reaches the public corner only with the person's consent, and over a shared cap it is held instead. Its scrubbed words are kept only if the person says so, and their edit may only remove whole words. The kernel gives the same answer in the browser and on the server (`convex/rooms.ts`, `convex/accounts.ts`, `convex/limits.ts`, `convex/proof.test.ts`, `e2e/kernel-parity.spec.ts`, `SECURITY.md`).

### 2026-12-16 - c6487ad

Added the time view of every crash on file, showed the day's voice spend on /proof, and put the clerk sweep under a Sentry monitor (`convex/sentryCron.ts`, `convex/crons.ts`). Convex features: crons.

#### Crash history

Added a WebGL2 time view below the corner drawing. The floor uses the corner's road lines. Crashes rise to their dates. Records without a placed movement stay dots. The table and month slider use the same dates as the view. The live query now includes the newest published public movement, without story text.

#### The claims match the code, both ways

`check-claims` now also fails when shipped code uses a partner that `hackathon.md`'s Partner stack does not list, or that has no row in the README's partner table, and when a table row's call is not on the line it cites. It reads which partners the code uses from `docs/facts.json`, which `npm run facts -- --check` keeps current. It failed on its first real run: AssemblyAI and WorkOS were used and not listed. The README now opens with a quick tour and a partner table (partner, call, file and line, what it does for the user), and the About page has a numbered judge walk-through.

#### Voice spend on /proof and a watched clerk sweep

/proof now has a Voice spend section: voice sessions charged today out of 300, and their worst-case cost against the daily cap, read from the same limiter counters the token mint uses. A session counts when its token is claimed, even if AssemblyAI then fails, so the number can only be high, never low. The clerk sweep cron now runs inside Sentry cron check-ins (in_progress, then ok or error) for a `clerk-sweep` monitor whose 10 minute schedule lives in `convex/sentryCron.ts`. A failed check-in never stops the sweep. The two-way claims check caught one drift on the way: a new import moved the AssemblyAI token call down a line, and the README citation was wrong until it was fixed.

#### The first screen says what it does

The home page now has one line under the title: tell how you almost got hit, and watch it land on the real corner, beside every crash on record there. A shared link previews with that line and a card made from a real capture of Halsted and Roosevelt, and `robots.txt` no longer 404s. /proof had listed Sentry traces as not built, while the voice path sends spans; the not-built row now names the part that really is still a frame, the neighbors' stories page, and a test ties the row to that frame. /proof opens with the crash records instead of the real-comment score. The README shows three live captures on its first screen and names the server settings voice and the clerk need locally. A blind agent given only the repo and the live site found these gaps. Also merged today: the lidar street scan under the time view, the four sound cues, shareable corner links, the AR view, the tab icon, native iOS and Android apps on the same Convex functions, and a `cv/` study that measures crossing gaps on staged drone video from the Universidad de Murcia (not one of our corners). A press that landed between a render's commit and its effects reached the previous render's handlers and could drop a second screen's words; the handlers now move in the commit, and a test reproduces the window. The `clerk-sweep` Sentry monitor checked in ok on its first production run once `SENTRY_DSN` was set on the server.

### 2026-12-16 - 57b7cb7

A model can now suggest the street while the person still picks it, and a story can be told by text or voice note instead of on the page (`convex/gateway.ts`, `convex/parse/gatewayCheck.ts`, `convex/photonSeats.ts`, `convex/photonTurn.ts`, `convex/photonVoice.ts`). Convex features: actions, HTTP actions, scheduled functions, crons, Photon component.

#### A second reader for the street, scored against the grammar

The grammar reads the turn well and the street it came from badly: on set B it drew 7 of 31 real comments right, and it also drew an arrow on 29 of the 269 comments without one clear movement from a named street, which /proof now shows beside the score. A second reader, `gemini-2.5-flash-lite` through AssemblyAI's LLM Gateway, now proposes a street and a movement, and the server keeps the answer only if both quotes are in the person's words, the street follows a word that says the mover came along it, and the street belongs to the same road user as the movement. Anything else, or no answer within 2 seconds, keeps the grammar's arrow. The prompt and every check were settled on our own generated test sentences, where the checks threw out 190 answers that guessed a street from the corner's name or gave the speaker's street to someone else's turn. Set B then ran once: the model changed 5 of 300 answers, 4 became right and none went wrong, so drawn right moves from 7 to 11 of 31. The intervals overlap, so that is too few comments to call it better. The check is off on the live site (`SW_GATEWAY` unset). Each check reserves the cost of its own request against the daily cap, a rule an automated security review asked for after a flat estimate could be beaten by emoji.

#### The model suggests, the person picks

When a spoken turn leaves more than one way in, the voice loop now asks the model street check which street the person came along, places the grammar's reading again with that street, and marks the approaches it keeps: "A model suggests Roosevelt Rd. Tap a street." It never picks. The person taps the approach and the save carries their tap, so a wrong suggestion costs one tap, not a wrong arrow. Typed and tapped tellings never go to the model, and an answer that comes back after the person picked, or for an earlier telling, marks nothing. The site had never said where spoken words go, even for the speech service. Now a line under Tell what happened says the voice goes to AssemblyAI before the mic starts and links to /about, and /about names the model only while the deployment's own switch is on, so neither page describes a step that is off. The check is still off on the live site.

#### Three fixes from a second model's review

A review of the voice-loop suggestion by a second model family found three real problems, each with a reproduction. The model was sent every turn of the voice session, while /about said one turn: /about and the data flow now say it sees what was said since Tell what happened. The browser asked the model even when every option lay on one street, where a street answer cannot help: it now asks only across streets. And a check answer could mark an old pick that stayed on screen after the person started talking again: a new voice session now voids it. /about also says the AssemblyAI account is set not to train on the audio, from its Data Controls page, and the data flow notes that the same page lists a 30-day deletion that its docs page does not.

#### The model street check is on

The check went live on the production deployment after the review fixes merged and main passed every check. A smoke run straight after the switch sent four real sentences through the live action: three recorded spoken tellings that never say which street the car came along were refused, and "A car coming down on Frey was turning right" came back as Frey and right. The day's spend counter rose by 1,225 micro-dollars for the four reservations, about 306 each. /about showed the model paragraph in a fresh tab, so the page reads the switch live. /proof now reads the same switch instead of saying the check is off.

#### /proof links the crash report

The R crash report was already served at /stats/report.html but nothing linked to it. /proof now links it under the crash records, and the live smoke suite checks that the link's target is the real report and carries the Georgia count from the snapshot manifest.

#### Corrections to earlier log entries

Four claims in older entries above were checked against what the repository and CI still hold:

- "2 violations planted in real files fail the real run" (the claims check entry) had no saved result. Re-run today: a vendor name the check knows, used by no code, added to `README.md` and `docs/data-flow.md`, made `npm run check:claims` exit 1 with one FAIL line per file; it exits 0 before the plant and after the restore.
- "one Playwright smoke test" (the starter entry) is wrong: `e2e/home.spec.ts` at that commit held two tests, one in the browser and one over HTTP.
- "passes 3 of 3 on the live URL and fails 2 of 3 against a deployment with no site" (the first deploy entry): no run report was saved, so these counts cannot be checked.
- "A Microsoft apt mirror answering 403" (the Playwright image entry): no retained CI log shows it. The two failed runs before that change failed on the end-to-end start race and on the secret scan.

#### Frey x Skip Spann gets its page

The backend had Frey Rd x Skip Spann Connector seeded (98 Georgia records), its road file, its models and a place in the time view, but the site's route table listed only three corners, so /c/ga-frey-skipspann drew "Page not found". It is now the fourth corner on the home page, with its road file and its two AR model files served. The live smoke suite had loaded that page on every deploy and passed, because it checked only that a heading showed and the site draws its own 404 with a heading and a 200. It now fails any page that renders "Page not found" except /nope; run against the deployed site before this change, it failed on exactly the two Skip Spann pages.

#### Monitors through judging

The live suite now types an account at the Chicago corner on the deployed site and checks it lands on the records on file with no request from the browser to AssemblyAI. It saves in the judge room with "Show it on the public corner" unticked, so nothing counts on a public corner, and marks the account removed with the page's own key (`e2e-live/typed.spec.ts`). A weekly check makes one paid model call through the site's own route and fails unless it returns a checked street and the day's spend counter moves, which shows the AssemblyAI account behind voice is still funded with no key in CI (`e2e-live/funding.spec.ts`; Mondays, and never on a deploy). `live.yml` keeps its daily run, adds the weekly one, and stops testing on schedule after 2027-01-23. Run against a deployment that does not exist, the typed, funding and smoke specs failed 12 of 12. GitHub never ran the daily slot on its first day, so a read-only probe on the builder's Mac checks health, `/status.json`, every corner's counts and the crash report each weekday morning; it passed against the deployed site and failed all 7 checks against the missing one. `docs/monitors.md` lists every monitor and every status a judge reads, with what keeps it true.

#### Text it instead

A person can now text what happened instead of using the page. The corner page and the judge room get a "Text it instead" panel: it takes a phone number or iMessage email and returns a shared iMessage line from Photon. The seat row keeps an HMAC of the number and the Photon assignment id, never the number. Our own webhook route checks Photon's signature before reading anything, scrubs the words, and stores ids and scrubbed words only. The `@photon-ai/convex` component gets a copy with every handle and word left out, queues the turn, and sends the replies. Each turn reads the words with the site's grammar, picks the corner from the streets it hears (or asks "Which corner?"), asks which way they were coming when more than one approach fits, and texts back the movement it read with "Reply YES". YES publishes through the same `rooms.open` and `accounts.add` path as the site, with engine `thread`. STOP deletes the held words and releases the seat. A sweep every 10 minutes deletes held words after 23 hours, so the consent line's "up to a day" holds, releases seats no one texted from after 30 minutes and every seat after 30 days. Photon sends nothing to a number until that person texts the line, so asking with someone else's number messages no one; the daily opt-in limit is per room, so a public flood leaves the judge room's. Voice notes get a reply asking for typed words; transcribing them is the next change. Off unless `SW_PHOTON=1`. `convex/photon.test.ts` drives the signed webhook end to end against a stubbed Photon API: a forged delivery is refused, a redelivered message is stored and answered once, nothing publishes without YES, no row, component message, request we send or log line holds the planted number or email (the scan is proven to fail on a planted one), and a failure to store logs fixed words only.

Before it goes live, a second-model review of the Text it instead change found 14 defects, all fixed in the same change. The scrub now also removes emails, web addresses and long numbers in any format, and a saved text account keeps no words, because a thread has no screen where the person checks them first. Only YES alone counts: STOP anywhere in a turn wins, "yeah" is words, and words beside a YES are read again. Every write is gated on the thread's revision, so a turn a newer message overtook changes nothing. A clarification keeps the first time the words arrived, so the one-day delete cannot be pushed back. The reply after YES says the account is saved and shows once the clerk checks it, and /proof counts "saved after a YES". A STOP release that Photon fails stays "releasing" and every sweep retries it; STOP works even with texting switched off. A create whose answer is lost keeps its seat and resends the same idempotency key, and the sweep adopts or releases any Photon assignment no seat accounts for. Typing someone's number on the site no longer changes anything about their seat or thread, and the answer is the same line for every caller, so it shows no one whether that number has texted. A thread keeps the room of its first text. After STOP, only the person's own START restarts the thread. A third review round found eight more defects, all fixed with a test each: a YES turn that a newer message overtook could still save, a delayed turn restarted the one-day clock, a STOP could be lost while texting was off or when typed with a voice note, a failed save could bring back a replaced draft, the sweep could release an assignment the person was already texting on or remove a seat mid-retry, and Photon refusals used up the daily limit. Requests refused for full seats no longer use up the daily limit, and the sweep reads only rows still holding words, in batches. `convex/photon.test.ts` now runs a fake Photon that keeps assignments, replays an idempotent create, loses a create's answer and fails a release, with one test per finding.

#### Voice notes on the text line

A voice note texted to the line is now heard. The webhook holds it back from its turn, and a scheduled action fetches the audio from Photon into memory, sends it to AssemblyAI's pre-recorded API with every corner's street names as keyterms, and checks the transcript in scheduled steps, so no action waits on a timer. The words are scrubbed like a text, Sorry Wave asks AssemblyAI to delete the transcript (which deletes the uploaded audio with it), and only then does the note join its thread, as the newest message, so a turn already running is not overtaken by a message it cannot carry. Nothing goes to AssemblyAI until Photon has delivered the consent line, which now says "Voice notes go to AssemblyAI to become text.", and only a note Photon got after that delivery is heard; a note sent before it is asked for again. A thread sent the older line, or with no proof its line was delivered, is sent this one first. Typed STOP beside a note stops the thread without downloading it. Each note takes a per-thread slot (6 an hour), a daily slot (200 a day) and its worst case, two minutes at $0.26 an hour, against the same `SW_DAILY_USD_CAP` as streaming voice; every request sets `audio_end_at` to two minutes, whatever length the note reports, and AssemblyAI bills only that range. A transcript that errors is still deleted. One that never finishes is answered, and the voice sweep deletes it later, along with any note whose hearing stopped part way. STOP marks every note still being heard, so none is read even after START. /proof counts voice notes heard, and its voice spend now covers them. The tests run a fake AssemblyAI beside the fake Photon and check each of these, and twenty-two mutations, each putting back one of the bugs, all turn a test red; one passed at first, until the typed-STOP test was made to check that nothing is downloaded. A review before merge found that the consent check passed for a note that arrived before the line was delivered, for a line Photon refused, and for threads sent the older line, and that a note claiming a short length was sent with no end point. A second review found that a webhook reaching us late made an early note count, a cancelled consent send was waited on forever, YES could save after a refused consent line, a spoken YES heard late confirmed a newer account, STOP or the off switch did not stop a hearing already running, and /about said only two minutes go to AssemblyAI when the whole file is uploaded and only two minutes become text. A third review, by a different model, found the off switch was read only when hearing began; it is now read again before the audio moves. Each is fixed with a test.

### 2026-12-17 - f66605e

The first real texts worked end to end, a saved story can be taken back from the page, and the corner clerk became a WorkOS Agent Auth agent in the WorkOS staging (test) environment (`convex/accounts.ts`, `convex/clerk.ts`, `convex/photonData.ts`, `convex/photonTurn.ts`).

#### The first real texts, and three fixes they showed

The first test of the text line from a real iPhone worked end to end: the consent line, a reading, YES, and a saved account that the clerk scrubbed and published two seconds later. The sentence was typed for the test, not a real near miss, so it was taken down through the clerk's own takedown route, and /proof now counts "saved after a YES" from the accounts a YES kept, so a story taken down is no longer counted. A voice note with the sentence "a car coming off Chastain turned right onto Frey" was transcribed word for word but lost its street: the grammar read "from Chastain" as where a car came from, but not "coming off Chastain" or "pulling out of Chastain". It now reads a street left with "off", "off of" or "out of" as where the mover came from, but only right after the turn's own words ("turned right off Chastain"), which counts first, or when the mover's own words say they were leaving it ("a car coming off Chastain", "a car that came off Chastain", "I was pulling out of Chastain"). A test covers each form, plus "out of nowhere", which names no street. The grammar's version is now 2. Set B's score and the recorded model check did not change. The first web voice telling filled three of /proof's five speed rows. The other two, "Movement read" and "Story saved", could never fill, because nothing timed them; both steps now write their time for every telling, typed or spoken. Three review rounds by two other AI models found more defects in these fixes. The first found four, each now fixed with a test: the speaker's own "pulling out of Frey" was given to the truck that turned, "a lot just off Chastain" was read as where a car came from, a save retried after a stale room wrote two times, and a failing timing writer could turn a finished save into an error. The second model then found that the speaker's "pulling out of Chastain" after someone else's turn still counted, and that "a truck pulled out of Chastain" did not; both are fixed. A last round by the first model found six sentences; four are fixed with tests, two that gave the wrong street and two that missed it. Two remain known misses: a subject lost after "and then", and a corrected turn ("left, sorry, right off Chastain"). Each leaves the street empty rather than wrong.

#### Take it back

A test telling from a phone showed that nothing on the page let a person remove a story they had just saved: `accounts.removeMine` existed, but only the end-to-end tests called it. The page now shows "Take it back" under a story right after it saves. It calls `removeMine` with this browser's room key, so the story stops counting and its kept words are deleted. The room also drops the landed arrow, so a big screen stops showing it, and the page clears the movement from its link. A failed take-back says so and keeps the story. A story saved by text still has no take-back, and SECURITY.md says so. Tests: two for the server, two for the page and one end to end against a local backend.

A second-model review of the first version found five problems, and four were fixed:
- A failed take-back was lost if a new telling started before the answer came back. The failure now stays on the page, with the button to try again, until a newer story is saved.
- A take-back that finished late moved the page and its link back to the start in the middle of a new telling. It now resets the page only while that story is still the one on it.
- The page said the words were deleted while they were still in the typing box. The talk control now starts over, so the words leave the page too.
- When the clerk had already taken a story down, taking it back left it on a big screen. `removeMine` now clears the room in that case too.

The fifth was not changed. After a new telling fails to read, the saved story's stamp and arrow are still on the page, so "Take it back" still removes the story that is shown. Tests: four more, each red before its fix.

A review by a different model of those fixes found one more problem. A take-back that finished after the page moved on still showed "Taken back" later, beside words from a newer telling. The line now shows only on the start screen that the take-back itself returned the page to. If the page has moved on, the take-back completes without a message. Two tests, both red before.

A third and last review round found three more timing edges, all fixed:
- New words typed while a take-back was being answered could be wiped by its reset. The typing box and the talk button are now locked until the answer comes.
- New typing or a new voice session ends the "Taken back" line, which is about the words that were there before.
- An older failed take-back no longer comes back after a newer story saves and the page moves on.

Three tests, each red before. No more review rounds on this change: three is the limit.

#### Claims audit fixes (T302)

A second-model audit of every claim on the judge-facing pages listed 40 rows. This change fixes the wording and numbers that did not match the code:
- The count line says "near-miss reports from people", because it counts published reports, not people. The MATCH line says the same.
- The record drawing's text alternative says how many marks the crashes are drawn as. Nearby crashes share a mark, and how near depends on the screen width, so the number of marks is a drawing fact, not a count of places. The 3D view's stacks read "STACKED HERE".
- Past the newest crash record, the time view's readout names the month of the last record, because the slider runs on to today.
- /proof names each speed step by what it times, and says that our own test tellings are included. The text counts say messages (texts and voice notes). The voice spend says it reserves the most each call can cost.
- The About page gives the model check's real input limit (600 characters) and the real hold time for texted words (up to 23 hours, then a cleanup every 10 minutes).
- README, SECURITY.md, docs/data-flow.md and this file say Sorry Wave asks AssemblyAI to delete transcripts, not that they are deleted. SECURITY.md and docs/data-flow.md also give STOP's release timing and when a refusal can tell a number something, and SECURITY.md gives the daily seat limit.
- The clerk's WorkOS organization, its permissions and its audit log are in the WorkOS staging (test) environment, and /proof, README, SECURITY.md, docs/data-flow.md and this file now say so. `npm run check:claims` fails if any of these five files stops saying that phrase, or if a surface it scans pairs the WorkOS name with production. It does not check every WorkOS mention.
- `npm run facts` now counts Photon, the gateway call and the voice-note calls as partner use. It also measures the components, workflows, jobs and pinned steps, so those numbers above the log are checked.

A review by a different model of the code in this change found eight problems:
- While the pile was lit, the drawing's text alternative counted the marks from before the lighting, when matches and the rest are drawn apart. It now counts the marks drawn.
- The partner scan no longer reads a host from a template whose literal start can run on into more host.
- An import ending in `.js` now resolves to its `.ts` file.
- The workflow count reads `.yaml` files and jobs with a comment, and each step's own reference must name a digest.
- Known limits, left as they are: a parameter that shadows a constant's name, which can overcount or undercount, and two that can only undercount: a host built inside a template expression, and the Sentry check-in, whose URL comes from the DSN at run time.

#### The corner clerk as a WorkOS agent (code only)

WorkOS turned on Agent Auth for the team. `SW_CLERK_MODE=agent` makes the corner clerk a WorkOS agent:
- A blueprint in the WorkOS staging (test) environment allows only autonomous sessions in the clerk's organization, with `story:scrub`, `story:publish` and `story:takedown`.
- Each scheduled run mints its own agent token with `agents.mintToken`, has WorkOS validate it at the blueprint's `tokens/validate` endpoint, and asks WorkOS to revoke the session when the run ends. Revoking is cleanup: if it fails, the work still stands.
- The HTTP routes validate a presented agent token the same way. WorkOS refuses a bad token with HTTP 400 and a code such as `session_revoked`, and the route passes that code on. Any other failure answers 503, and a refused token writes no audit event.
- The refusal demo on /proof is live in agent mode: a new session is valid, is revoked, and is checked again. A second blueprint that may only scrub gives the scoped refusal.
- /proof describes the clerk by the mode the server reports, so it names Agent Auth only when the server runs it.

Before the code was written, a probe on WorkOS staging minted, validated and revoked a session, and the next validation answered `session_revoked`. Eighteen new tests: fifteen fail on the old code, and three guard what the old code already did (no blueprint or no mint keeps a story pending; the API-key line on /proof). Three planted faults each turned tests red: no revoke, no organization check, and any 400 taken as a refusal. A second-model review found four problems. Three were fixed: /proof had promised the revoke always succeeds, a 400 with no code was untested, and bypass and off were described as the API key. The fourth was not a defect: a scheduled run that is refused records the refusal, the same as with an API key.

#### Agent Auth live, and the second claims audit

Sorry Wave's production deployment runs the corner clerk as a WorkOS Agent Auth agent, in the WorkOS staging (test) environment. After #81 deployed, Sorry Wave's production got `SW_CLERK_BLUEPRINT_ID`, `SW_CLERK_BLUEPRINT_SCOPED` and `SW_CLERK_MODE=agent`, and these checks ran against it, all in the WorkOS staging (test) environment:
- A token minted from the clerk's blueprint, sent to `/api/clerk/scrub` for an unknown story, answered 404 `story_not_found`: WorkOS validated it and the route reached the story check.
- `not-a-key` at `/api/clerk/publish` answered 403 `invalid_agent_access_token`. The same session, revoked, then answered 403 `session_revoked`.
- The /proof refusal demo answered the live revoke and the scrub-only agent's `missing story:publish`.
- A judge-room story, words not kept, was published by the scheduled clerk in 2 seconds and then taken back. Its WorkOS session reads revoked, and WorkOS's own audit log names the agent instance as the actor of both steps, where earlier runs name the API key.
README, SECURITY.md, docs/data-flow.md and this file now describe the agent, with the API key as the fallback mode.

A second claims audit of the judge-facing pages, by a different model, found 22 of the first 40 rows fixed, 3 accepted and 15 open, plus 12 new problems. This change fixes the wording ones:
- SECURITY.md had said that without a Big screen the words stay in the browser. They do not: speech goes to AssemblyAI, an unclear spoken telling goes to the model street check, and Save sends the words. It now lists the three. Clearing the Big screen's words is a request; if it fails, the 15-second clearing covers it.
- STOP while a voice note is heard: a step already under way, a transcription included, can still finish, and its words are thrown away with nothing kept or answered. The docs had said the words are never read.
- After STOP, the release of the line at Photon is scheduled for about 20 seconds later, and a failed one is retried by the sweep.
- The reply to a voice note that may have come before the consent line now says the line could not be confirmed, because the same reply also covers a send that is pending, failed or missing. A test pins the words.
- /proof labels the clerk link "WorkOS clerk (staging)". The other clerk labels name no partner. A whole voice session is timed through setup, speaking and shutdown. The count of voice notes heard shows a plus once the message count reaches its cap, since it is read from those messages.
- The corner legend reads "Each mark groups nearby crashes. The number is how many." It had said each mark is a spot.
- The Chicago caption says an arrow is the first vehicle in a record we could place on a street going straight, turning or making a U-turn.
- README's three captures are new, from the deployed site. The README describes `check:claims` by what it can see (imports and partner hosts), not as finding every partner.
- An unrecorded transcript is a request to AssemblyAI to delete it, the voice-note size limit is at most 10 MiB, and the T302 entry above names which document gives each detail.

Row 15 is accepted with this reason: the restart line ("You stopped this thread. Reply START to begin again.") is sent only to a stopped thread that holds a seat again, so START works whenever someone reads it. A stopped thread without a seat gets no reply.

#### A texted story's "saved" line survives a newer message, and the deploy no longer waits on Sentry

Texting YES saves the story, then the turn texts back that it saved. In the thread's collapse mode a newer message cancels a turn's unsent replies, so a person who texted again while that turn ran was never told the story saved. Now the line is kept on the thread until Photon has sent it, the way the consent line already was. Each turn that is not STOP sends any such line still owed, as one of its own replies; one mutation queues the line and records the send's outbox key, so no other turn can see it unsent once it is queued. A later turn drops a line Photon sent, waits on one still being sent, and sends again one that was cancelled or refused. STOP deletes the lines, a save whose messages came before a STOP keeps no line even after START, and a line is not sent more than 15 minutes after its save (`noteSaved`, `savedOwed` and `sendSaved` in `convex/photonData.ts`, `convex/photonTurn.ts`). Two limits are accepted: if Photon's answer to a send is lost, the line can arrive twice, as the consent line can; and a turn that began before the line was recorded leaves it to the next turn.

Two rounds of second-model review shaped this. The first version sent the line outside any turn when a newer message overtook the turn. That was unsafe: STOP takes effect only when STOP's own turn runs, so in the gap the line could go out after the person texted STOP, and a send outside a turn is not cancelled or held back by the switch like every other reply. That version never shipped. The second round found a send and its key recorded in two steps (so two turns could send the same line), a cap of 3 lines where a thread may save 5 stories in 10 minutes, and a slow save that crossed a STOP and a START. All three are fixed. A third round found no product defect, only two tests weaker than their titles; both now run the real path (a send still pending at Photon, a real START). Tests in `convex/photon.test.ts`: the line goes out once, from the next turn; STOP that overtakes the save sends only the stop line; a cancelled or refused line goes out again; a line past 15 minutes is dropped; a save from before a STOP keeps no line after START; a line whose send is still pending is not sent again; YES sends its line once and later turns never repeat it. Four of them fail on main and on the first version, and each new guard's test fails with that guard removed. docs/data-flow.md says it.

The deploy of #82 was cancelled twice at its 4-minute limit, both times inside the Sentry source-map upload, after the backend push and before the site upload. Sentry CLI v4 waits in CI for up to five minutes until Sentry has processed the upload, and that processing had slowed. `scripts/sentry-sourcemaps.sh` now passes `--no-wait`: the step returns once Sentry accepts the files, Sentry still processes them, and a rejected upload still fails the deploy. The next deploy uploaded in about 5 seconds and passed the live smoke suite.

### 2026-12-18 - 09dfe48

A texted story can be taken back by its number, Mastra scores the reader once a day, and the home page finds the nearest corner from a picked point (`convex/photonText.ts`, `convex/mastraEvalRun.ts`, `convex/presence.ts`). Convex features: crons, Node action, geospatial component, presence component.

#### TAKE BACK by text, by number (written 2026-12-17)

A story saved by text can now be taken back. Its "Saved" line ends with "Reply TAKE BACK 1234 to remove it.", where 1234 is a four-digit number worked out from the story's account id (`takeBackCode` in `convex/photonText.ts`), so nothing new is stored. Replying TAKE BACK (or UNDO) with that number, when that is all the turn says, takes back exactly that story through the same steps as the site's "Take it back": it stops counting and leaves the corner (`takeBack` in `convex/photonData.ts`, using `savedUnder` and `takeBackAccount` from `convex/accounts.ts`, which `removeMine` now shares). The turn's revision check and the removal are one transaction. Only the thread's own stories can match, so a guessed number cannot reach anyone else's. A number two of the thread's stories share takes neither. TAKE BACK with no number only says how. The turn sends one reply that names each number with how it went ("Taken back 1234. It no longer counts.", "1234 is already off the corner.", or that no story here has it), so a spent reply budget cannot leave a person with half the answer. A texted story keeps no words, so the reply says nothing about deleting words.

STOP keeps its meaning and takes nothing back; when the newest story is still up or waiting to be checked, its reply adds "Stopping does not take back your saved story." It does not offer TAKE BACK, because after STOP only START is read and the line is released about 20 seconds later. YES and TAKE BACK in one turn do neither, keep the reading waiting for YES, and say to send one on its own.

The first design took back "the newest story" with a bare TAKE BACK. Three rounds of second-model review each found high-severity ways it could take the wrong story, and each fix opened the next: a turn overtaken after its revision check; a text or voice note delivered after a newer save; a few milliseconds between Photon's clock and ours; a message with no time; a delayed "Saved" line for one story telling the person to TAKE BACK, which then took a newer one. A number in each Saved line removes all of these by construction: the command names its story, so when it arrives, and in what order, no longer matters. Kept from those rounds: the revision check and the removal in one transaction; a "Saved" line is checked against its story when it is recorded and when it is sent, so a story taken back, here or by the clerk, gets no line afterwards (one already handed to Photon can still arrive); and a text that reads as the command only once a link or number is cut out of it ("take www.example.com back") is marked, so it is not the command.

A fourth and final round, on the numbered design, found no wrong-story path left, and three smaller defects, all fixed. Two were contrived ways to build a command out of something the person did not send as one, both reaching only that person's own story: "TAKE BACK" padded with about 590 spaces and then a five-digit number was cut to 600 characters, leaving a four-digit one, so a text cut to fit is now marked and is never a command; and a typed caption "take https://example.com" with a voice note saying "back 2972" was scrubbed and joined into "take back 2972", so a caption and a heard note together are never a TAKE BACK, while a voice note alone still can be. The third: with one reply left in the hour, a turn answering two numbers sent only the first answer, which was "no such number" while the other story had been taken back; the turn now sends one reply naming each number. No fifth round was run.

One defect was found while testing: the name scrub read "TAKE BACK" in capitals as a person's name and stored "[name]", so the exact command the Saved line asks for was never recognised. `scrubThread` now keeps a text that is only the command, with its number, as the command. Tests in `convex/photonText.test.ts` (the command with and without a number, the scrub, the number, the Saved line, mixed turns) and `convex/photon.test.ts` (take back by number and its count, no number, exactly the named story when it arrives late and twice, a number that matches nothing, another thread's real number touching nothing, an overtaken turn, the owed line dropped, the clerk-removed line, the STOP line with and without a story up). Undoing the thread scoping, the match by number, the drop of an old line, the scrub's kept number, the cut-text mark, the caption-and-voice rule or the single reply each fails a test. The two-stories-share-a-number refusal has no test: making two real account ids share a number is not practical here.

#### The live timing checks take the median of three loads (written 2026-12-17)

The two @perf checks on the deployed judge door (`e2e-live/perf.spec.ts`) timed one page load each, so one slow load on a shared runner could fail a deploy or the daily Live run with nothing wrong. Each now loads the page three times, each in a fresh browser context with the same device and target so nothing is cached, prints every load, fails on any load that measured nothing, and checks the median of each number. The budgets did not change. A run against production printed three different loads per test and the right medians (laptop LCP 536, 624 and 660 ms gave 624), and both passed; with the laptop FCP budget set to 100 ms for one run, the test failed on its median of 280 ms, so a slow median still fails.

#### TAKE BACK and STOP tested live by text (written 2026-12-17)

On Stephen's iPhone, against production at 4321eeb, at 8:01 PM ET, with no YES sent:
1. "TAKE BACK" with no number got the exact how-to line: "To take a story back, reply TAKE BACK and the number from its Saved message, like TAKE BACK 1234." The voice-note draft held since 3:20 PM was untouched.
2. "STOP" got "Stopped. Your held words are deleted and this line will be released.", without the "Stopping does not take back your saved story" line. That is right: his only saved story was already taken down, so no story was up.

The numbered path (the Saved line's number, then TAKE BACK with it) is still untested live. His number's thread was first seated in the public room, and a thread keeps the room of its first text: the room is set once on the thread row, and asking for a seat from the judge page returns the existing seat. A YES from that thread would publish publicly, so it was not sent. Testing the numbered path needs a number that has never texted the line, seated from the judge room.

#### Our street and movement scorers run as a Mastra workflow

Mastra is now in the product, for scoring only. A Node action (`convex/mastraEvalRun.ts`) runs a two-step Mastra workflow once a day from a cron, and by hand with `npx convex run mastraEvalRun:run`. The steps are read and score. The read step runs the deployed parser and geometry kernel over every speech fixture (228 rows of generated speech, not human), using the corners' stored legs. The score step runs three Mastra scorers on each row: legMatch, movementMatch and streetResolved. They are plain functions with no model call and no cost, checked against answers written by hand. The written legs moved from `kernel/place.test.ts` to `data/evals/speech/expected.ts`, and each sentence gained its named streets. When Mastra reports the run succeeded, the action reads the run back from Mastra's store and records a score only if the stored run is a success, with each scorer's count taken from the result Mastra saved, beside the Mastra run id and the time the score was recorded. /proof shows the newest run under "Scored every day". Mastra's run state goes to its own tables through an internal mutation, so the deployment has no admin key and no public storage function. The telemetry switch is set before this code calls any Mastra function, and Mastra reads it each time it would send. The live texting turn does not use Mastra.

Why only scoring: the earlier spike showed in-process that a Mastra run can wait for YES and resume 10 minutes later, publishing once. Moving the live texting turn onto it would replace the turn logic that four review rounds hardened, two days before the deadline, so the spike code was cut.

Checks:
- The tests run a full workflow over all 228 rows: 228 of 228 on every scorer, one Mastra snapshot under the same run id, and no fetch call.
- A planted wrong leg lowers legMatch alone. A planted wrong turn lowers movementMatch, and a planted extra street lowers streetResolved. A transcript with a street cut out, or with no turn, is scored down from the reading side.
- A run that scored no rows is refused, and so is a score with a row missing or a count above the total. A deployment missing a fixture corner fails the run without recording it.
- If Mastra's last save of the run's state fails, the run records nothing. If that save is lost while answering that it worked, the read-back finds no success and the run records nothing.
- Mutation checks: each scorer forced to always pass, the empty street list, the record guard, the missing-corner refusal, a public storage mutation and the missing telemetry switch were each tried on their own. Every one failed its test.
- Second-model review, one round on the diff, found four real defects, all fixed. High: the score was written inside the workflow, before Mastra saved the run's final state, so a run whose last save failed still showed a score. Medium: a transcript with both streets but no turn lost its streets, which lowered the street score. Low: the record guard took a count above the total or a short row set. Low: the telemetry wording claimed more than the code shows. A second round on the fixes found nothing of medium or worse and confirmed the read-back by losing the final save; its two wording notes were applied. Putting the record back inside the workflow fails both save tests, and skipping the read-back fails the lost-save test.
- `check-claims` now counts Mastra files, so dropping mastra from the Partner stack fails it.
- A real run in a local Convex backend, through `npx convex run mastraEvalRun:run` after `npm run seed`, ended success with 228 of 228 on every scorer. Its Mastra snapshot is about 200 KB, under Convex's 1 MB document limit.

Supply chain: `@mastra/core` 1.89.0, `@mastra/convex` 1.9.4 and `zod` 4.6.7 are pinned exactly. The lockfile gains 132 packages, from 368 to 500. `npm audit signatures` on the installed tree passed: 439 packages with verified registry signatures, 163 with provenance attestations. CI now runs it on every push. The test for the known malicious release (OSSF MAL-2026-6010) stays in `npm test`.

#### /proof says the scorers can fail

The first Mastra run on production (run 3acd44c5-6029-4ec5-a911-b3882282eeef, dispatched by hand after the deploy of 6d44ab7) scored 228 of 228 on all three scorers, and /proof shows it. Three perfect counts read as untested, so the "Scored every day" block now ends with one line: "The scorers can fail: in the tests, a planted wrong leg, turn or street lowers its own count." It links to `convex/mastraEvals.node.test.ts`, where those planted rows are. The ProofPage test checks the line and the link.

#### Nearest corner from a picked point, and "N here now"

Two more Convex components, pinned exactly: `@convex-dev/geospatial` and `@convex-dev/presence`.
- Home page: "Or pick a point on the map" opens a drawing of the lower states (Natural Earth, public domain, `src/map/usStates.ts` baked by `npm run map`). A tap or the arrow keys pick a point; `geo.nearestCorner` answers with the nearest corner and its distance, or says no corner is within `NEAREST_WITHIN_M` of that point. The app never asks for the device's location and never looks up a typed place. The map loads only when opened, so the core bundle does not grow.
- Corner page: "N here now", a count of open tabs and nothing else (`src/components/HereNow.tsx`, `convex/presence.ts`). The presence room is the corner's public slug, never a storytelling room, and no presence token leaves the server. A visible tab sends one heartbeat at a time, the next `PRESENCE_INTERVAL_MS` after the last is answered, and watches the count only once it is counted; a hidden or closed tab says goodbye and stops watching. The whole site takes `PRESENCE_DAILY_HEARTBEATS` heartbeats a day (`presenceDaily`), about a fifth of Convex Free's monthly function calls at the worst case; past that the heartbeat is refused and the page hides the count. A daily sweep clears tabs that left without a goodbye, `SWEEP_BATCH` per run, scheduling the next run while more remain.
- `scripts/check-claims.mjs` now fails when `convex/convex.config.ts` installs a component with no README row citing that line (read with the TypeScript parser, so a commented-out install does not count), when a `@convex-dev` dependency is not installed, and when the README does not say "Vector search is not used" while no code uses it. No embeddings and no vector search: they need a paid model.
- `scripts/check-banned.sh` now fails on any use of the device's location or a geocoder in shipped code.
- Nothing here draws a heatmap, scores risk or labels a corner safe or dangerous.

#### A whole-repo review before the Week 1 submission

One second-model review of the whole tree at 26ba3d6 (not a diff), and one read of the README, SECURITY.md, /proof and /about against the code by a third model family. Every finding was checked against the source before any change. Fixed, each with a test that fails when its fix is taken out:
- High: a spoken YES whose webhook reached us after a text the person sent later could confirm a draft it never saw. "Later" is now judged by the note's send time.
- High: with texting switched off part way through, a finished transcription still kept its words and its held copy for up to 23 hours. Texting off now drops them, as STOP does.
- High: the saved line that carries a story's TAKE BACK number took from the hourly reply limit, so a busy thread could save a story and never get the number. That line no longer counts against the limit; saves stay capped at 5 in 10 minutes.
- Medium: any browser could add a "thread" account through the public `accounts.add`, and /proof counts those as saved after a YES. Only the internal `accounts.addFromThread` makes one now.
- Medium: STOP's "does not take back your saved story" line checked only the newest story.
- Medium: a corner still in its first seed could open a room and take a texted story, while the map and "here now" already hid it.
- Medium: a held public save landed with no word that it will not show. It now says so.
- Medium: the judge texting panel did not say that a number which texted the public line first stays public.

Claims fixed: /proof called set B's negatives comments that "describe no movement", but the label rule counts only one clear movement from a named approach. /proof's save timing is now "Save answered", since refused saves are timed too. The README rate-limiter row said every cap is per minute and per day; the windows run from a minute to a day, and the daily dollar cap is the ceiling. SECURITY.md now counts four ways words leave the browser (the Big screen's live words were missing). This log's header now lists five components and the presence sweep, says the rate limiter caps the writes a visitor can repeat rather than "every write", and gives the seed command its required deployment flag. The live typed smoke test now fails if a story it landed cannot be taken back.

Recorded, not fixed: two stories in one thread can share a take-back number (about 1 in 9000 per pair); TAKE BACK with that number takes back neither and says so. A corner page left open for more than a day can hold its expired room until reload. "AssemblyAI is set not to train on it" on /about comes from the account's Data Controls page (see the voice-loop entry), not from code.

#### The time view's crash-density haze (T506), off by default

Stephen lifted the plan's heatmap bar on 2026-12-17, for features that real users do not need. Risk scores, rankings and "safe" or "dangerous" stay barred.
- Under the time view's legend, a checkbox "Where crash reports pile up" turns on a faint gold haze inside the time cube where crash records cluster, clipped at the date handle. One line comes with it: "More traffic means more reports. This is not a safety rating." The swatch beside the words fades like the haze, the canvas label names it, and every record stays drawn on top. No number is drawn from it.
- `src/machine/volume.ts` bins every record (dots and arrows) into a 32 x 32 x 48 grid over the corner and the time axis, blurs one voxel along each axis, and scales by `log1p(8v)`, so one record reads as 1 and the stack of 655 records at Atlantic x Flatbush does not flatten every smaller cluster. `volumeLayer.ts` raymarches it as a `Data3DTexture` (at most 48 steps), after the three.js volume rendering example (MIT, credited in the shader). First built on 2026-12-16 in PR #52, closed then under the bar, and ported here onto main.
- The haze code is its own chunk (1.5 KB gzip), fetched the first time someone ticks the box. Core JS stays 164.3 KB gzip; the time view's chunks went from 251.2 to 252.1 KB of 280. The checkbox shows only on a GPU and only at a corner with three or more records. The haze waits for the same idle gate as the lidar floor, and if its first four draws take a median over 24 ms it is removed and the page says "This device cannot draw the haze."
- Headless Chromium in CI is a software renderer, so CI never draws the haze. Unit tests cover the binning, the switch, the words (a test fails on rating words such as safe, dangerous, risk, score or rank) and the driver; the drawn path was checked by hand on an Apple M5 Pro GPU against production data.

### 2026-12-18 - 3602b1b

Nobody's words are public any more, the Stories tab lists real stories by movement and month, and the corner work panel was cut (`convex/parse/scrub.ts`, `convex/stories.ts`, `convex/publicWords.test.ts`). Convex features: indexes, paginated queries.

#### Kept words lose the day and the time of day

A second-model review of the Stories list found that the scrub kept weekdays, some dates and times of day ("on Monday at noon", "on the 17th of December at noon"). Those words were already returned by the public `accounts.matches` query for published stories whose consent stores words, so a story's words could say more than the month the site promises.
- Before the fix, a read-only scan of production's public queries (`corners.list`, `corners.pile`, then `accounts.matches` for every corner, leg, turn and room) found 0 published stories, so 0 with a day or time in their words. `corners.live` agreed: 0 published public stories at all 4 corners.
- `convex/parse/scrub.ts` now removes:
  - weekdays, short forms ("Tues", and "Sat" after "on" or "last"), possessive and joined ones ("Friday's", "Friday-night");
  - dates ("the 17th of December", "3rd December", "May first", "on the 3rd," and "17/12"), and a day of the month said alone ("The 17th was cold", "on 17th", "on 12.17", "on may fifth", "the 3rd of the month"). After a turn or a move ("left on 3rd", "walking on 17th") an ordinal is read as a street and stays; "on the 17" is always a day;
  - holidays, noon, midnight, dawn, dusk, rush hour, after school and the wee hours;
  - parts of day ("in the morning", "late-night", "nighttime");
  - clock times in other forms ("7.30am", "19h", "0730", "seven-thirty", "half seven", "10 minutes past 7");
  - a bare hour or range after at, around, about, after or before ("at 8", "at 7 or 8", "5 or 6 pm", "around 730", "quarter of seven").

  Each becomes `[time]`. The month stays, and so does "yesterday" said alone; "yesterday morning" goes with its part of day. So do the ranks, speeds and counts in the tests ("on the 3rd and final lane", "doing about ten", "about two or so cars"); some others are read as times ("he was the third and I was fourth"), which removes too much rather than too little. This reverses an earlier rule that kept parts of day, so "at night" no longer survives, though it says something about the light.
- The day rules, and the rule for an hour said before a part of day ("seven at night"), run after the name rules. Times written with digits or as a clock ("8:42", "half seven") are found before names. A first version ran the day rules before names, and a second-model review found it split names: "On Fridays Jordan crossed" kept "Jordan". A second review then found the guard for day-named streets ("Friday Way", "Sunday Court") ran before the name, plate and phone rules and shielded what stood next to "Way" or "Court": "MY NAME IS ANA WAY" and "HIS PLATE WAS KJH4821 WAY TOO FAST" kept the name and the plate. That guard now runs after those rules and shields only a Title-case day word before a Title-case suffix. A time word before a lowercase "road", "street" or "lane" is no longer read as a street name ("at night street lights"), except "dawn", "sunrise", "sunset" and "twilight", which also name streets ("Sunset Blvd"): "at dawn street lights" keeps "dawn".
- A third review found three forms that split what the base scrub removed whole: "I saw Anna Six at night" kept "Anna" (the hour rule ran before names), "Call me at 555. 0142." kept "0142" (a run-together clock time took "555"), and "at 5P-0123" kept "0123" (a short "at 5p" clock form). The hour rule now runs after names, a run-together time never ends where more digits follow, and "at 5p" is read as a time only before a clause end or a short word ("at 5p we left"), never before a plate's other half ("at 5P KJH"). Each case is a test that fails on the earlier rules.
- Stored words, and words a public query returns, are scrubbed until a pass removes nothing (`scrubKept`). The consent page shows one pass; `accounts.add` refuses an edit of it that would store a word the full scrub of the telling removes. One pass was not always enough: in "at 8:42-my name is maria lopez" the name only shows once "8:42" is a label. Two passes were the most any of about 650,000 mixed test sentences needed.
- Every words path uses it: saving, the clerk's second scrub, a room's live words and texted words. (Since then no public query returns words at all; see "nobody's words are public".)
- `wordsRescrub.batch` (internal, run by hand) re-scrubs saved words a page at a time, with a dry run that only counts. Words that scrub to nothing are stored as no words.
- Words are free text. A time said in a form the scrub does not know can still get through, so the docs no longer promise that the words say the month at most.
- Tests: 77 new scrub cases were red before the fix (a day or time removed, a story word kept, a name kept whole); the other new keep cases already passed and stay as controls. Also red before: a page-to-query test and a stored-words test in `convex/accounts.test.ts`, a live-words test in `convex/rooms.test.ts`, and five re-scrub tests. Each of nine planted faults turns tests red: a dry run that writes, a cursor ignored, the second guard removed, one pass only, live words not re-scrubbed, empty words kept, day rules before names, street words protecting time words, and hours read after plates. The second review added 49 scrub cases (47 red on the commit before it; the other 2 are keep controls for the new rules) and one `accounts.add` edit test, and six more planted faults each turn a test red: title suffixes shielded before names, "or so" before any word, no speed exception, "sun" after "this", "sunset" read as a time before a street, and no edit recheck. Rerunning the reviewer's own fuzz on the fixed code: names the base removed and this branch kept fell from 2,206 cases to 16 (two names the base removed only by accident, "June Park" and "Morgan Night"), and plate and phone cases matched the reviewer's tested fix at 2,025 (plates that also read as times, such as "0730"). The rerun also caught one new leak, "at 555.0142" read as "at 5:55", fixed with its own test.

#### Nobody's words are public

Written 2026-12-18 02:15 EST. Until now a published story with a consent that stores words showed its scrubbed words to anyone through `accounts.matches`, and a room's live words reached anyone with the room's id through `corners.live`. A scrub can only remove what it recognizes, so we stopped returning words instead.
- No public query or HTTP route returns a person's words, whatever the consent. A story on a corner shows its arrow, its movement, "Same way as N on file" and its month.
- The owner still sees their words: the page or app keeps them on the receipt after Save, and reads its own room's live words back with the room's key.
- A judge room's Big screen shows that room's words through `corners.judgeWords`, scrubbed again when read. A public room's Big screen shows the arrow, its progress, the stamp and the match line, never the words; the web no longer sends a public room any words.
- The iOS and Android apps show other stories as a count and the latest month ("2 other stories told this way, latest in December 2026") instead of their words.
- `convex/publicWords.test.ts` lists every string each public query, mutation and action can return, all 32 read by hand, and every HTTP route. It fails on a new function, a missing one, a new string path, a words field outside the two owner paths, a function with no return validator (`gateway.check` and `speech.mintToken` had none and now do), and a new route. It was red with `wordsKept` planted back in `accounts.matches`. A second-model review found the first version missed a string under another name and a module dropped from the walk; the reviewed list closes both. A second review found it could not see a `bytes` field or a module in a dot folder; both now fail it. A route's response is checked by `convex/publicProof.test.ts` for the read-only routes, not by this list.
- The read-only scan of production's public queries for the entry above found 0 published stories at that time. It could not see stories already taken down.

#### The Stories tab lists real stories (N3)

Each corner's Stories tab was an empty frame that said "Not built yet". It now lists the stories people chose to show there.
- `stories.list` (`convex/stories.ts`) reads a corner's published stories from the public room, newest first, a page at a time, through a new `by_corner_pile_status` index. A new page asks for at most 50. A loaded page keeps its range through Convex's query journal and grows as stories are published into it; the client splits a grown page by sending `endCursor`, so the query passes it through. Judge-room, pending, held, private and taken-back stories are never read. Each story comes back with its month, its approach, its turn and the kind of party that moved: no words, day, time, device key or room.
- The page says each story in words ("A vehicle coming from the west on Roosevelt Rd, turning left.") beside a small arrow, with "Show more" for the next page. With none yet it says "No stories are public here yet. When someone chooses to share theirs, it shows up here." and links back to tell one. One line says how a story gets there: the person who told it agrees to share it (the "Show it on the public corner" box, or YES by text) and the corner clerk publishes it.
- The page never shows a story's words. A first version showed them behind a switch; a second-model review found the scrub keeps some days and times ("on Monday at noon"), which breaks the page's month-only promise, so the words were cut. The same review noted that the corner page's `accounts.matches` already returned consented words; that predated this page and is now fixed (see "nobody's words are public").
- The list and its paged query load as their own chunk, so core JS stays 184.4 KB of 185.
- `convex/publicWords.test.ts` failed on the new `stories.list` until its strings were read and listed: the month, the leg and Convex's two paging cursors.
- /proof's "not built yet" row is gone, since nothing on the site is an empty frame now; the live smoke and console checks fail if "Not built yet" appears on any page.
- Tests: nine in `convex/stories.test.ts` (what is listed and in what order, what comes back, never the words, paging, the new-page cap, a pinned range, a corner in its first seed, a count that is not a whole number, an unknown corner). Planted faults each turn a test red: oldest first, no cap, words returned, and `endCursor` dropped. The page tests cover the list, the empty line (only once the list is exhausted), loading, Show more (focus stays on it while it loads, then moves to the first new story, and a hidden line says how many are shown), reading on by itself when a loaded range empties, a build with no backend and a failed load. `e2e/stories.spec.ts` saves a story to the public corner at Chastain x Frey on the local backend, finds it on Stories without its words, takes it back and sees it leave without a reload. It also reads the paging cursor `stories.list` returns: on the local backend, which production also runs, it is 168 bytes with no readable run longer than 6 characters, holding neither the story's id nor its creation time (as digits or float64 bytes). The check first proves it flags a planted cursor that does.

#### The native apps' cloud test runs are credited

The native apps' device runs (PR #94) used a cloud device service. README's "Also used while building" line and the partner evidence now credit Revyl as test tooling only: it ran the iOS simulator build and the Android builds against the production deployment, and ships no product code. `scripts/check-claims.mjs` now knows the vendor, with no product evidence, so those lines pass as written exceptions and any other line naming it fails the check; a planted product claim in README failed it.

#### The scrub runs a pattern at a time on the page

Written 2026-12-18 03:50 EST. After "kept words lose the day and the time of day" made the scrub larger, the two loop timing tests in `e2e/loop.spec.ts` failed 10 times on CI, on branches and on main: nine times a long frame over the 100 ms cut (101 to 140 ms in the five logs I read) and once a land-to-lit gap of 106.3 ms. The cut stays. Main had passed it in its 18 runs before. Rerunning the job turned those runs green, which hid the cause instead of fixing it.
- The cause: the consent sheet ran the whole scrub in one piece as it opened, while the arrow starts to move, and the scrub's first run compiles about 70 patterns. In Chromium on a fast laptop that first run took 20.3 ms; with the CPU slowed four times, about 87 ms. The `\p{L}` and `\p{N}` letter and number classes are about two thirds of the compile, but they stay: what counts as a letter in a privacy filter is not worth changing for speed.
- `convex/parse/scrub.ts`: `scrubSteps()` is the scrub as 58 steps, one pattern or one pass of a pattern loop each. `scrub()` runs every step in one go, so the server and every scrub test are unchanged (634 parse tests pass as they were).
- `src/components/slicedScrub.ts`: the sheet scrubs a slice at a time, about 4 ms each, the first before the browser paints. With the patterns compiled the words show in the first frame; before that the sheet says "Checking your words." and holds Save. `warmScrub` compiles the patterns in idle time a step at a time, so the sheet is usually quick.
- Measured in Chromium, longest unbroken block of scrub work: 20.3 ms before and 1.0 ms after at normal speed; about 87 ms before and 4.5 ms after at a quarter speed. The total is the same.
- The loop itself, typed at once with no wait, four runs each: at a quarter speed, every run before had a 95 ms frame as the sheet opened, and none after. At a sixth of the speed, frames of 144 to 154 ms in every run before; after, 75 to 85 ms, and one run of four had a 111 ms frame. What is left is the frame in which the arrow lands (51 to 94 ms in the dev build), which is next.
- Tests: 400 made-up tellings scrubbed all at once, a step each in turn, give what `scrub()` gives. That test fails when the scrub keeps state between runs (a shared buffer, planted), while the 634 parse tests still pass. The sheet's checking state, the idle steps of the warm-up and a warm-up that never runs in a real page each have a test that failed on a planted fault.
- A second review found two gaps, both fixed. The warm-up could wait forever on a page whose idle slots never reach 8 ms: now one step runs after 10 short slots in a row, and each timer slice runs at least one step. And no test failed when every pattern ran in one step: a test now counts the patterns each step runs (9 at most, of about 70) and fails above 12. With every yield moved to just before the sort, it fails while the 634 parse tests pass.

#### Frame timing runs on a production build

Written 2026-12-18 05:01 EST. The frame-timing tests ran on the Vite dev server, whose React checks add 50 to 90 ms to the frame in which an arrow lands. Nobody who opens the site gets that build. Even after the scrub fix, a dev-server frame check failed 2 of 19 CI runs (the years view's "warm sweep, no long frames").
- `playwright.config.ts` has a "timing" project: `vite build` into `dist-e2e/`, served by `vite preview`. It runs `e2e/timing.spec.ts` after every other spec, one test at a time, in the same CI job, so the check names do not change. `e2e/loop.spec.ts` and `e2e/machine.spec.ts` keep what the page does on the dev server, with no timing.
- The frame cut comes from CI. In 25 runs of a land on a production build, the longest gap between two animation frames during the loop motions was 16.7 to 33.4 ms (p95 33.4 ms), and no long animation frame was reported. That p95 plus one 60 Hz frame (16.7 ms) is 50.1 ms, so the cut is 50 ms, the line above which the browser reports a long frame at all (it was 100 ms on CI and 50 ms locally). In 11 more runs with that cut, no frame went over it, in the loop or in the years view's tilt.
- Also measured in those 11 runs, bounds kept: land to lit 5.7 to 16.7 ms (bound 100 ms); a press ends the tilt in 0.2 to 0.7 ms (100 ms); tilt 1198.5 to 1214.2 ms (1200 plus or minus 180); sweep 798.6 to 814.3 ms (800 plus or minus 120). The drag's snap took 150 to 167 ms in 12 runs (p95 167 ms); its bound is that plus one late frame (33.4 ms), 200 ms, where it was 400 ms on CI and 250 ms locally.
- Proved red: a 150 ms busy loop planted at the land fails both land timing tests on CI (in 3 runs) and locally, and only those. A 150 ms busy loop at the tilt's start went unseen at first: a long frame's start is its first task's, before the tilt's start mark, and the check counted only frames that started after it. It now counts every frame that overlaps the tilt, and fails on that plant (a 156.4 ms frame).
- One dev-server test failed once on CI for a reason of its own: it counted the loop motions, and when the street is picked slowly the follow from "Draw it" ends first, so the list holds two of them. It now checks the motions by name; a probe with a 1.5 s pause gave the list of four.

#### The signature check gets one retry

Written 2026-12-18 05:11 EST. Twice on 2026-12-18 (09:52 and 10:04 UTC) the Unit tests job failed in `npm audit signatures` with EMISSINGSIGNATUREKEY: "@testing-library/jest-dom@8.0.0 has attestations but no corresponding public key(s) can be found". The same lockfile passed locally (446 packages with verified registry signatures, 167 with verified attestations), on main in between and on the next run, and the registry's key list showed the same two keys on four uncached reads.
- `scripts/audit-signatures.sh` runs the check, and once more after 30 s if it fails. The job fails when both runs fail, and both runs' output stays in the log. npm is not pinned, and the check is never skipped.
- `--selftest` runs it against a fake npm: two failed runs fail with both in the log, a failed run then a passing one passes, a passing run runs once. A copy with no retry, and one that passes after two failures, each fail the self-test. CI runs the self-test before the check.

#### The corner work panel is cut

Written 2026-12-18 07:36 EST. "Who is already working on this corner" (#110): a Convex action searched official agency sites with the Firecrawl component and read each page it found. A row was kept only when the page named the corner's streets and its title and one sentence were on the page word for word. The bar to keep the panel was real rows for at least 3 of the 4 corners. Two production runs kept none that passed, so the panel, its weekly cron, its three tables, the component and its package are removed, and it leaves the Partner stack and the README.
- Run 1 (07:11 EST, budget 120): 4 searches, 10 pages read, 60 credits (4839 to 4779, the run's own count). It kept 2 rows, both in New York, and both repeated the page title as the sentence ("COMPREHENSIVE SAFETY PLAN" twice). Chicago's search found no agency page to read. Both Kennesaw corners found only campus parking pages.
- An earlier reading that morning was 4849, with the production tables still empty. Those 10 credits are NOT VERIFIED: no run or probe I made accounts for them.
- Probes, called directly (18 credits, 4779 to 4761): `site:` in the words returns no results, with or without a domain list. Cobb County, Kennesaw, ARC and GDOT's main site gave nothing that names Frey, Chastain or Skip Spann. GDOT's document host holds the Skip Spann Connector public meeting handout (PI 0010157), found only with that host in the domain list.
- #113 searched that host first, added a second Chicago search, and refused a sentence that repeats its title or names no street, at read time and when listed. It read the two New York PDFs again.
- Run 2 (07:33 EST, budget 62): 6 searches, 8 pages read, 57 credits (4761 to 4704, the run's own count). It kept nothing. One New York PDF repeated its title again; the other's sentence was not on the page. The GDOT handout's title was not in the 2 pages read. The Chicago Vision Zero reports were not about this corner. The word-for-word and agency checks were not loosened.
- Spent on the panel: 135 credits counted by runs and probes (60 + 18 + 57), plus the 10 NOT VERIFIED.
- Production keeps the pages both runs judged, in tables nothing lists now, and the component's API key in its environment; nothing reads either. Before the cut, pushing this schema to a local backend that held a row unmounted the component and dropped the tables' indexes without an error.

### 2026-12-18 - a2e7953

Tuned the grammar and scored it on held-out comments, and cut how much the pages read from the backend (`convex/parse/lexicon.ts`, `convex/tallies.ts`, `src/corner/usePile.ts`). Convex features: queries, mutations, realtime queries.

#### The grammar is tuned on set B and scored on held-out set B2

Written 10:59 EST. Before this, the grammar drew 7 of set B's 31 movement comments right. It was tuned on set B's own comments, so set B became a dev set. Set B moved from 7 to 18 of 31 drawn right, refusals from 16 to 7 and wrong answers from 8 to 6, and false draws rose from 29 to 33 of 269.
- Held-out set B2 (300 comments from the same two sources, drawn and labelled before any tuning and pinned by hash) was scored once with main's grammar (673a903) and once with the tuned one. Drawn right went from 4 to 6 of 22, refusals from 12 to 10, wrong answers stayed at 6, and false draws rose from 30 to 37 of 278. Most of set B's gain did not carry over, and the intervals overlap, so neither change is clear. No B2 comment was read during the tuning or after the scoring.
- `npm run evals -- --b2` scores B2. A recorded scoring needs a reason, and `npm run evals -- --check` and a test fail when the grammar changes after the last one. A planted byte in the lexicon turned both red.
- A second AI model reviewed the tuning four times. The two other review models were out of credit and out of quota, so no third model ran. Each round found accounts the branch read worse than main. The fixes that followed rounds 3 and 4 narrowed rules instead of adding them, and the 15 accounts round 4 found now read as main does, each with a test. Misses main also had stay: a corrected turn that names both streets, and a correction by the speaker after someone else's turn.
- The model check replays its recorded set B answers with the new grammar, with no new calls: 19 of 31 drawn right with the model, 34 false draws. PARSE_VERSION is now 3.

#### Smoke runs and docs merges stop spending the free backend reads

Written 14:37 EST, updated 15:25 EST. Convex's free plan caps database I/O and data egress at 1 GB a month each, and both were about a quarter used two days into the month. Most of it is reads, and our own deploy smoke runs are the likely main reader (an estimate: there were 42 deploys in a day). Three changes, and a data note:
- Each deploy's smoke run now loads each kind of page once: 14 tests instead of 27 (25 functional and 2 timed). One of the 14 opens no page: it fetches every corner's road file through the map the deployed scripts use and checks each equals that corner's file in `data/corners`, so a broken upload of a corner nobody opened still fails the deploy. The timed checks (six loads of one corner) and the repeat loads (three more corners, every stories page, two more widths of the home page) run only in the daily Live run, which runs all 27.
- Every live test page sets a localStorage key that makes the corner page send no "here now" heartbeat, except one check on the Georgia corner that must count itself. A local end-to-end test on the production build counts the heartbeat mutations on the websocket: one without the key, none with it. With the key check removed it counted one, and failed.
- A merge whose changes since the live release are only docs, tests or tooling skips the deploy (`scripts/deploy-paths.sh` keeps the list; a path not on it deploys). The base is the release in the live status.json, so a code merge whose own deploy was skipped still deploys under a docs merge. It skips only when the newest deploy attempt (read from the Actions API, every attempt of every run) succeeded and is that release: a deploy pushes the backend before it uploads the site, so a failed deploy can leave a newer backend behind an older status.json. Its selftest covers 29 cases, including the live mode against a stub; every case added for a fix failed before the fix. Tailwind now reads class names only from `src` without its tests, so a skipped merge cannot change the CSS: a class planted in a test file or a doc no longer reaches the stylesheet, and one planted in a site file still does. Seven rules no element uses (`.transition`, `.invisible` and five more, made from words in docs and tests) left the stylesheet.
- GDOT's crash data team answered by email that showing the Georgia data in a free app is fine, and that it must not be used in a paid app. `data/README.md` records it, paraphrased, and Sorry Wave stays free on every platform while Georgia dots show.

#### One frame over the timing cut on a CI runner

Written 15:52 EST. At 20:37 UTC the push run of #126 (d7bdecf) failed `e2e/timing.spec.ts`, "the pile lights within 100 ms of the land, with no long frame during the loop motions": one frame of 52.4 ms against the 50 ms cut. The same commit passed that test in its pull request run and 3 of 3 times locally, and the test had not failed in main's last 30 CI runs. The commit's only CSS change took out seven rules that no element uses. One re-run passed. The cut stays at 50 ms; another failure like it gets looked into as a regression, not re-run.

#### The pages read stored counts, and each deploy checks a judge room

Written 16:36 EST.
- `corners.live` and `proof.summary` read every crash record of a corner on every call, though the shown records change only when a seed finishes. `seed:finishRecords` now writes each corner's counts in the same transaction (`convex/tallies.ts`), and the judge door's points in a second document, so `/proof` still runs the real kernel on them beside a plain recount. Bytes read per call, measured in `convex-test` with all four snapshots seeded: `proof.summary` 483,076 to 25,444; `corners.live` on Halsted x Roosevelt 177,992 to 2,233, on Atlantic x Flatbush 221,307 to 1,544, on Chastain x Frey 58,082 to 1,075, and on Frey x Skipspann 25,695 to 1,009. `corners.pile` is unchanged: it returns the records. A tally from another snapshot or version is never read; the pages count the records instead. `scripts/deploy.sh` runs `seed:backfillTallies` after each backend deploy.
- A room code that is no room's id (a link cut short, a typo) now reads as a gone room. Before, the room queries failed validation, the page said the room did not load, and Sentry got an error.
- Each deploy's smoke run now also opens a real judge room's screen at the judge door (`e2e-live/room.spec.ts`): it must render with no console error or failed request, and the page must send no mutation or action, so no heartbeat and no story. 15 tests per deploy instead of 14. The room expires on its own after a day.

#### The signature check waits minutes, and the daily run tests the live release

Written 16:41 EST.
- One retry 30 s later did not clear EMISSINGSIGNATUREKEY: it failed at least 8 times today, and each time a re-run about 20 minutes later passed. `scripts/audit-signatures.sh` now retries only that error code, with tries starting 0, 60 and 180 s after the first. Any other error fails at once. The check moved out of the Unit tests job, whose limit is 3 minutes, into its own Registry signatures job with a 6-minute limit.
- The daily Live run checked out main's newest commit and compared the deployed site with it. After a merge that has not deployed, that could fail with nothing wrong on the site. It now checks out the commit named in the site's `/status.json`.
- The road file check now counts only a path under `/assets/`.

#### A quote from A Better Cobb

- The README's "What people said" carries one line from Sam Foster, Board Member, A Better Cobb, in a reply-all email to Stephen on 2026-12-18: "Visualizing all of these crashes in one place is amazing". Quoted word for word, named with his title, and nowhere in the product's screens.
- The email is private, so no check in this repository can compare the quote with its source.
- If he asks for his name off, the line becomes "a board member at A Better Cobb" the same day.

#### The pile sends the point, the day and the movement

- `corners.pile` now sends each crash record's id, local day, x, y and movement key, and nothing else. The vehicles, collision type and pedestrian flag stay on the server. The page never read them: the years view draws the arrow from the movement key (#130, live first, so pages opened before this change keep their arrows).
- Pile bytes per first visit to each corner page before this change, measured on the live site at release c11915b: Halsted x Roosevelt 100,118 B (384 records), Atlantic x Flatbush 153,712 B (674), Chastain x Frey 26,400 B (226), Frey x Skipspann 11,909 B (98).
- Going from the home page to a corner inside the app downloads the pile a second time. That is a separate change.

#### A corner's pile is downloaded once per visit, not once per page

- Going from the home page to its corner inside the app downloaded the whole pile again: the home page's subscription closed before the corner page's opened. Measured on the live site at c11915b, that was a second 100,118 B for Halsted x Roosevelt.
- The pile now goes through convex-helpers' query cache (`ConvexQueryCacheProvider` in `src/main.tsx`, `useQuery` from `convex-helpers/react/cache` in `src/corner/usePile.ts`). It keeps a subscription open for 5 minutes after the last page that uses it closes, so the next page reads the copy already held.
- `e2e/pile-cache.spec.ts` counts the pile subscriptions the production build asks for, from home to the corner: 2 before this change, 1 after.

#### /proof says no story is saved before you confirm; the link card and a big-font phone

- /proof now says "No story is saved until you confirm it: the page shows the arrow, and the text line says the street and turn and waits for YES." It says "no story", not "nothing": before YES the text line holds the words as a draft, and a Big screen room holds live words. It names only the web page and the text line, and a test fails if it names the native apps. The steps it names are tested where they happen (`src/components/CornerLoop.test.tsx`, `convex/photonText.test.ts`).
- The link preview card (`public/og.png`) carries the home page's current line. Only its text block changed; the capture of Halsted and Roosevelt and the data credits are byte-identical.
- At 320 px with a 20 px browser font the home page was 349 px wide. The corner list is now a size container: below 14rem each region tag takes its own line. The header e2e check at that size now includes the home page; it failed on the old code and passes now.

#### What taking a story back keeps, and what a deploy leaves behind

- A taken-back account keeps its corner, room, pile, seat, approach, turn, other party, movement key, month, engine, status ("removed"), clerk fields, parse version and kernel hash; its kept words are deleted. Every line that tells a person what taking back does matches that: the site's "Taken back. It no longer counts, and its words are deleted.", the text line's "Taken back 1234. It no longer counts.", `docs/data-flow.md` and `docs/monitors.md`.
- SECURITY.md said "Accounts keep the month". The account's own fields do, but Convex stamps every row with its exact creation time, and the scheduled clerk sends that time to WorkOS as its audit event's time (`convex/clerk.ts`, `audit`). The row and the WorkOS bullet now say so. No public query returns an account's creation time.
- The README's deploy lines now say each deploy's smoke test, and each daily Live run, leaves one removed judge-room account row at chi-halsted-roosevelt, by design, so nobody counts those rows as users.
- `scripts/deploy-paths.sh` lists `tools/writeup/*` as never deployed: #133 deployed only because its image tools were not on the list. Tailwind scans only `src/`, and nothing the build runs reads `tools/`. Its selftest has three new cases, and the tools-only case fails without the entry.

### 2026-12-19 - 4f6d6db

The phone apps ask the person to confirm the reading before a save, and a reading names the vehicle that was said (`convex/accounts.ts`, `convex/photonText.ts`, `convex/parse/lexicon.ts`). Convex features: queries.

#### The phone apps confirm the reading before a save (written 2026-12-18)

- The iOS app (build 4) and the Android app (versionCode 2) now show what the server read before Save, in the text line's own sentences ("A car was turning left from the west on Roosevelt Rd."), one per approach the words allow. Save stays off until the person taps one. Before this, an app saved the server's reading and asked only when the approach was unclear.
- The sentences come from a new public query, `accounts.reading`. It takes the corner and the words, stores nothing and logs nothing, and returns the turn and one sentence per approach, or the parser's refusal code. Its words cap is a room's and a save's, 4,000 characters (the text line keeps 600). A test checks that every table is unchanged after a call (`convex/accounts.test.ts`).
- The apps send the tapped approach and turn with `clientVersion: 1`. With that version the server refuses a save that lacks either, reads the words again and refuses with `READING_CHANGED` when its reading differs; the app then shows the new reading and waits for a new tap. Builds already in testers' hands send no version and save as before.
- Each platform has a UI test that Save stays off until a reading is tapped (`ios/UITests/JudgeFlowTests.swift`, `android/app/src/test/.../ReviewSheetTest.kt`). Each failed on the old app first: iOS "Consent alone must not enable Save", Android "Failed to assert the following: (is not enabled)". /proof still names the web page and the text line only, until these builds ship.

#### A reading names the vehicle that was said (written 2026-12-18)

- Every reading said "A car was" for any vehicle, so a bus story asked the person to confirm "A car was turning right...". The text line, and now the apps' confirm step, both use this one sentence (`heardLine` in `convex/photonText.ts`); the site shows an arrow, not this sentence.
- The parser's 41 vehicle words now live in one list, `VEHICLE_WORDS` in `convex/parse/lexicon.ts`, each with the words a reply says for it: "A bus", "A truck", "An SUV", "A car". The parser's vehicle pattern is built from that list, so the two cannot drift. When another driver moved, the reading names the vehicle only when the party's word names a kind, is not part of a place ("the bus stop", "the bus-stop", "a bus station", "the pickup line"), is not "parked", and every vehicle word in the story names that same kind. Otherwise it says "A vehicle": no vehicle word, a word that names no kind ("driver", "vehicle", a brand that makes cars and trucks), a place, a parked vehicle, or any other vehicle word ("a car near a parked truck", "in front of my car", "a driver next to a truck"). "A truck stops before turning" keeps its truck: only "stop", not "stops", makes a place. The check reads the parser's party, so a story the parser misreads in another way can still name the wrong vehicle. The speaker ("You were"), a cyclist and someone walking read as before. A reply uses only the list's fixed words, never the word as the person typed it.
- Tests in `convex/photonText.test.ts`: a bus story says "A bus was", a story with "someone" or "driver" says "A vehicle was", a story naming two kinds says "A vehicle was", a car story still says "A car was", and every word in the list gives its listed words. The bus and no-kind tests failed on the old line ("A car was"). The two-kinds, place and parked tests failed on earlier versions of this change ("A car near the bus stop", "Someone near the bus stop" and "the bus-stop" read "A bus was"; "A driver next to a parked truck" and "Someone next to a parked truck" read "A truck was"), and each fails again when its check is removed. The "truck stops" test fails when "stops" is a place word. The car test failed on a mutant that maps "car" to no kind.
- Not changed here: the parser still reads "bus" in "a cyclist near the bus stop" as the other party, so that story is saved with a vehicle as the other party, and its reading now says "A vehicle was" where it said "A car was". "Stop" after a party noun was taken out of the parser's place words on purpose (57978ce), so "a truck stops before turning left" keeps its truck.
- The same 41 words, so nothing the parser reads changed. Held-out set B2 was scored again on purpose for the new grammar hash, and every number matched the last scoring.

#### A vehicle word inside a place is not the other party (written 2026-12-18)

- The parser took "bus" in "a cyclist near the bus stop turned right" as the other party, so the story was saved with a vehicle as the other party, and `accounts.matches` returned it as one. Now `partOfAPlace` in `convex/parse/lexicon.ts` decides when a vehicle word is part of a place, never a road user:
  - Lane, shelter and rack as before, and now station, depot and terminal, always make a place.
  - Stop, line or stand after a hyphen makes a place ("the bus-stop").
  - One stop, line or stand makes a place in one frame only: a place word such as "near", "at", "passing" or "beyond", then "the", "a" or "an", then at most one more word ("near the bus stop", "passing the bus stop", "in the school pickup line").
  - Every other wording reads as main read it: "I saw a truck stop and turn left", "the approaching truck stop and turn", "two of the cars stop", "one of the trucks stops", "a car lines up", "near another bus stop" and "near the taxi stands" keep their vehicles.
- A reply's vehicle words (`heardLine`) skip a place's vehicle word as a second vehicle, so "A car near the bus stop turned right" reads "A car was" and "A cyclist near the bus stop" reads "A cyclist was". A reply names no kind when any stop, line or stand follows the party's word (`maybeAPlace`): "near another bus stop", "near the taxi stands" and "a truck stops before turning" read "A vehicle was", since the word may be a place the parser kept.
- Where the other party shows: `accounts.matches`, a public query, returns its kind (vehicle, cyclist or walker). The iOS and Android apps decode it but no view shows it. The site never reads it. The text line and the apps' confirm step say it through `heardLine`.
- Three earlier versions of this change read places more widely. A second-model review, four rounds, found each read some stories worse than main, such as "I was going straight on Frey when I saw a truck stop and turn left from Chastain" as the speaker going straight. Every story it found is now a test that pins main's mover, turn, street and party: "saw a truck stop", "watched a car line up", "saw a cyclist stand up", "one of the trucks stops", "two of the cars stop", "the approaching truck", "a passing car" and "the first of those two cars". Replies that named a vehicle it found ("near one of the taxi stands", "near another bus stop", "near two taxi stands") are tests that now read "A vehicle was". Each part of the rule fails a test when it is removed or widened.
- A sweep of 15,444 generated stories compared this change with main: 9 kinds of subject, 5 adjectives, 6 vehicles and 6 verb forms where the vehicle moved, and 3 movers by 12 place words, 8 forms such as "the", "another", "two" and "one of the", 6 vehicles and 8 place endings. No story reads worse than main; 5,460 now name the road user who moved. Where a vehicle moved, every reply says what main said or "A vehicle"; where a vehicle word was a place, no reply names that vehicle.
- Every reading of the 600 set B and B2 comments, the generated-speech rows and the parser test sentences was compared between main and this change: 1126 readings, and one differs, "I was passing the bus stop going straight on Frey when a truck turned left from Chastain", now the truck's left turn where main read a bus going straight.
- `PARSE_VERSION` is now 4, since the parser reads some sentences differently. Stories saved before this change keep the party and the version they were saved with.
- Set B and held-out set B2 match their last scorings in every number. Set B: 31 movements, 18 right, 7 refusals, 6 wrong. B2: 22 movements, 6 right, 10 refusals, 6 wrong. Only the recorded parse version changed. B2 was scored again on purpose for each grammar hash of this change (runs 3 to 7).

#### A corner leg id must end in a compass suffix (written 2026-12-18)

- `streetOfLeg` in `src/kernel/place.ts` reads a leg's street by its compass suffix ("chastain-e") and throws on an id without one, which would stop the text line's YES before it replies. A new record check, `legId compass` in `data/record-checks.mjs`, refuses such a corner before anything is sent: the seed scripts and `seed:upsertCorner` run the same table. A leg id is now a lower-case street, then -n, -ne, -e, -se, -s, -sw, -w or -nw.
- Proved on a planted copy of `ga-chastain-frey.json` with "chastain-east": the seed dry run on main accepted it; with this check it refuses with the reason, and the shipped-corner test fails the same way. All four committed corners pass. This was a BACKLOG item from the #122 review.
- A snapshot staged before this check could still have gone live through `seed:finishRecords`, which re-read only the key list. It now also refuses a staged or first-seed snapshot whose legs fail the same rule, before any write, and the corner keeps what it showed. A test plants such legs in the table: without the guard, the bad snapshot went live.

#### A pickup's cab is "a vehicle", never "a taxi"

- "A crew cab turned right from Chastain onto Frey" was saved with the cab as the other party, and the text line's reply said "A taxi was turning right". `PICKUP_CAB_BEFORE` in `convex/photonText.ts` now reads crew, extended, ext, king, double, quad, super, mega or sleeper right before "cab" as a pickup's cab, so the reply says "A vehicle". Only the reply's words change; the parser's reading is the same.
- The pickup's word counts only where its phrase opens the words ("A crew cab turned right", "Crew cab turned right", "Two crew cabs"), or opens a sentence or a clause after a comma with a word such as "the" before it ("I waited. The crew cab", "Then, a crew cab"). Review found real taxis that a wider rule took "A taxi" from: "When I left the quad cabs were turning right", "Me and my crew cabs kept turning right", "A taxi passed a crew cab and turned right", "A flight crew cab". Each is a test that reads "A taxi", as on main. "I saw a crew cab turn right" still reads "A taxi", as on main; that follow-up is in `docs/PARTY-IDENTITY.md`.
- "King Cab" and "Super Cab" (and "SuperCab") are pickup names, so they read "A vehicle" where main said "A taxi". They are the two approved exceptions, each listed in the PR with main's reply, the new reply and the reason.
- A sweep of 27,344 generated texts compared the reply with main's: 0 of 21,800 controls changed, and all 5,544 pickup texts read "A vehicle". The replies over every movement in set B, B2 and the speech rows (562): none differs from main. 43 mutants of the rule each fail the suite. A run of 20,000 spaces before "cab" takes under 0.2 ms.

### 2026-12-19 - bdfd11f

The Android app opens corners again, with a test that holds the server to what the shipped apps read, and Gemma 4 31B was tried for the street check and not switched to (`convex/corners.ts`, `convex/nativeContract.test.ts`, `data/native-contract/replies.json`, `docs/DECISIONS.md`).

#### The Android app opens corners again

- From 2026-12-18 no Android build (versionCode 1 or 2) could open a corner: the screen said "Couldn't load". The change that stopped `corners.pile` sending the collision type had dropped the key itself, and Kotlin's decoder fails a whole reply when a key with no default is missing. iOS kept working, because Swift reads a missing optional key as nil. Found by installing the release build on a physical Pixel 10, before the app was published.
- `corners.pile` sends `collisionType: null` on every record again, so installed apps work without an update. The type itself still stays on the server.
- In the Android app every nullable reply field now has a default, so the next build keeps working when such a key is left out.
- `convex/nativeContract.test.ts` runs the server's own functions through one visit (open a corner, speak, read back, save, remove) and compares the 23 replies and refusals with `data/native-contract/replies.json`. It also fails when a reply lacks a key a shipped app requires or sends it as another type, and a deploy waits for that check. Both apps' tests decode the same file with their current models and with a frozen copy of the shipped ones, and both native CI workflows now run when the file changes. Before the fix, the Kotlin test failed on it with the phone's own error: "Field 'collisionType' is required".
- After the deploy, the same release APK (versionCode 2, not rebuilt) opened Chastain x Frey on the Pixel 10 against production. A typed story reached Review with 2 choices, and Save stayed off until one was picked. Nothing was saved. That same file is now public as the GitHub release [android-v1.0-rc2](https://github.com/StephenSook/sorry-wave/releases/tag/android-v1.0-rc2), published later that day.

#### Four checks that stopped reading too early

- Each sent a long text through a pipe to a command that stops at the first match (`grep -q`, `head -1`) under `pipefail`. The writer can then fail, and the shell reports its failure instead of the match.
- One failed a local gate run at random. One is the deploy step that looks for the new release in the live site's scripts: it could call a good deploy a failure. One reads the live site's `status.json`.
- The fourth is a guard that could pass when it should fail: the check that `.env.production` holds only public names. A bad name above a very long list got through. The real file is 264 bytes and holds only public names. A review found this one; the first search had missed it.
- None of them stops early now, and the two guards have a self-test case with a long text that failed first.

#### Gemma 4 31B tried for the street check, not switched

- AssemblyAI announced Gemma 4 31B on its LLM Gateway on 2026-12-18. I ran it on the same 528 comments as the live model, with the same frozen prompt: the 228 dev takes and set B, once. The rule for a switch was committed before the first recorded call.
- It fails four of the eight lines. With it, set B scores as the grammar alone does (18 of 31 right, against 19 with the live model), so the site keeps `gemini-2.5-flash-lite`.
- It is faster: half of the dev calls came back within 398 ms, against 884 ms. But in 17 of 18 takes where the street is said, it found the right street and turn and then marked the answer "none".
- The recorder now stops before the call that could pass its spending limit. The whole test cost $0.085 at list price. The table, and why the Dictation API stays off, are in `docs/DECISIONS.md`.
- The proof page says it in one short paragraph beside the live model's scores, with every number read from the recorded results.

### 2026-12-20 - 6ef1394

A daily job adds new crash records for Chicago and New York, every count says its day, and more stories name the right road user beside a parked vehicle (`convex/recordsRefresh.ts`, `convex/parse/roadUsers.ts`). Convex features: crons, actions, mutations.

#### A daily job adds new crash records, and every count says its day (written 2026-12-19)

- Once a day a Convex cron reads the open crash data of Chicago and New York and adds each record that is not on file yet. It never changes or removes a record, uses no token and no account, and asks a city site at most once every 9 seconds.
- The two Georgia corners are not read. Their records come from a file downloaded by hand, and the page says so: "Updated by hand."
- Every public crash count now says the day it was on file. `npm run check:facts` fails a count in the README, this file, the image captions or the rendered proof page that has no day or the wrong one.
- The proof page says when each city was last checked. After 48 hours with no good check it says "Not updated since", with a reason only when the failure shows what went wrong. Each run also reports to Sentry.
- The snapshot's sha256 still names the file the seed read. Records added later are not in that file, so the page labels it "Snapshot sha256".
- Two reviews found that a crash filed before its vehicles would have gone in without them for good, and that one silent city could stop the whole run. Both are fixed and tested. A third review, by another model family, found nothing wrong in the job and two gaps in the check on dates. Those are closed too. The design and its limits are in `docs/RECORDS-REFRESH.md`.

#### The phone apps say which day a count is from (written 2026-12-19)

- The iOS and Android corner screens now read "384 crashes on file as of Dec 16, 2026, within 40 m, Aug 2015 to Nov 2026." Under it is the site's own line about how fresh that is: the last daily check for Chicago and New York, or Georgia's "Updated by hand."
- The words are not typed three times on trust. The site's functions write ten corners and their lines to `data/native-contract/freshness.json`, and each app's tests must build the same words from the same corners.
- This is iOS build 5 and Android versionCode 3. Neither is built for release or published yet.

#### The write-up pictures show the dated counts

- The pictures from the live site were one release behind: they said "226 crashes on file within 40 m", and the site now says "226 crashes on file as of Dec 16, 2026, within 40 m". All of them are built again from the deployed site.
- `tools/writeup/capture.py` now asks the site's public API for each count and its day, and the page must show both. It stops if the site shows fewer records than `docs/facts.json`, or if a Georgia count changed, since nothing adds to those two corners.
- The numbers picture was titled "What the site holds today." With a daily job that title goes stale, so it is now "What is on file.", and each count says its day.

#### The road user beside a parked vehicle or a place is the one named

- "A cyclist next to a parked truck turned right" was saved as a truck, and "A cyclist near another bus stop" as a bus. A new last step, `convex/parse/roadUsers.ts`, now names the cyclist. It runs after the parser has picked the turn, the correction and the streets, and it can change only the road user's name, so none of those can move. The rules and every story are in `docs/PARTY-IDENTITY.md`.
- Two narrow fixes came first and are parked, #141 and #143. Both changed how the parser finds the subject, so each review round found stories that read worse than before. This time the design page came first. A review of its first version found eight problems before any code existed, and the design that was built is the smaller one that was left.
- The step answers only when every word from the start of the clause to the move fits one fixed frame, and every other word in the story is on a list of harmless phrases ("almost hit me", "didn't signal", "I was crossing"). Otherwise the parser's own name stays, also where it is wrong. The page lists those stories, and one must-fix for the later design: "A cyclist next to a parked truck turned right. He turned right, sorry, left." still names the truck.
- Four sweeps against main, 911,216 generated stories: 0 read worse and 0 controls changed. 31,899 now name the right road user. All 23 stories that stopped #143 read exactly as on main, and so do the 1,126 readings (set B, set B2, the speech rows and the parser's test sentences).
- The first version changed 2,794 controls, all of one kind ("A cyclist passing a broken-down bus next to a parked truck turned right"). The new name looked right to me, but a changed control counts as a regression here, so the frame now takes one standing vehicle at most.
- A review of the code found six faults that the sweeps had missed, because no sweep had such words. Five named the wrong road user: a later truck's correction, a comparison ("in the same lane as a cyclist next to a parked car"), "I take that back", a tractor trailer's cab called a taxi, and a cyclist "who was driving". The sixth was slow: 27 ms on a story of 1,300 repair words. Each is a test that failed first. The step became stricter.
- A second review, by another model, broke it again with plain words: "but never mind", "it was another car", "my fault, a jogger did". I made up 26 more, and 19 also read worse than main. The step had a list of ways to take a name back, and no such list can be complete. So I turned it around: it now lists what is harmless to hear after the turn, and one word outside that list keeps main's name. 130 new ways to take the name back found no story that reads worse. The price is 23,855 fewer stories named right than before that review. They read as on main.
- A third review found the same hole on the other side, in the words before the clause: "The truck that nearly hit, but just missed, a cyclist beside a stopped truck turned right" named the cyclist. So those words must now be harmless too. My own attack then found a full stop that started the check afresh inside "Chastain Rd." and "5 p.m.", so nothing starts it afresh now. Neither change cost one of the 31,899 stories. A fourth review, by the second model again, found nothing. Each of 141 planted faults fails a test.
- Set B2's fingerprint now covers the new file too; the test that checks what the grammar imports caught that it had to. `PARSE_VERSION` is now 5, and B2's eighth to eleventh scorings match the seventh in every number.
- I had not seen the name on production when I wrote this entry. I said that only a saved story and the text line's reply carry it, which was wrong: the query that the phone apps ask before a save does too. The entry "a test that cleans up after itself, also when it times out" has the live check.

### 2026-12-20 - 69b9572

Read the first daily crash-record run, found why Sentry reported sweep timeouts that were not real and changed where the check-in id is sent, and made the live test clean up after itself (`convex/sentryCron.ts`, `e2e-live/refresh.spec.ts`, `e2e-live/typed.spec.ts`).

#### The first daily crash-record run passed, and Sentry was not watching it

- The daily refresh ran on production for the first time at 10:37 UTC. Chicago and New York both passed with nothing new: 384 and 674 crash records on file as of 2026-12-20. The two Georgia corners did not change, as designed. The numbers are in `docs/RECORDS-REFRESH.md`.
- I went to read the run in Sentry and found nothing there. The monitor for this job is disabled: Sentry's plans include one cron monitor, and the clerk sweep has it. My own notes from 2026-12-16 said it was disabled, and I built on it anyway. So the README, `docs/monitors.md` and `docs/RECORDS-REFRESH.md` claimed a watch that did not exist. They are corrected.
- The daily live suite now watches the job, at no cost. `e2e-live/refresh.spec.ts` reads the line a judge reads on the Proof page, and fails 48 hours after a city's last good check. With the browser's clock one second past that, both corners failed.

#### A second frame over the timing cut, again on a slow CI runner

- The push run of #153 failed the same land timing test as on 2026-12-18: one frame of 51.8 ms against the 50 ms cut, 52.4 ms that time. I had written that another failure would be looked into as a regression, so I looked before I re-ran anything.
- #153 changed no file that the page is built from, and the same commit passed that test in its pull request run and twice on my machine. Both failures came on slow runners: the end-to-end suite took 3.5 and 3.4 minutes there, against 2.3 to 2.5 on the fast ones. In the 24 newest runs with a reading, the six slowest all had a longest frame of 33 ms or more, and most others had 17 ms.
- So I read it as the runner, which is likely and not proven. One re-run passed. The cut stays at 50 ms. A third failure does not get a re-run until the numbers are looked at again.

#### Sentry reported 131 sweep timeouts that were not real

- From 2026-12-16 through the 11:05 UTC run today, the clerk sweep's monitor held 559 good check-ins and 131 timeouts. No run was missed and none failed: each full day has 144 good check-ins, one every 10 minutes, which is all of them.
- The fault was mine. I sent each run's check-in id in the URL, and for a JSON check-in Sentry's code reads only the body. With no id, Sentry pairs an `ok` with the latest open check-in. When it handles the `ok` first, there is none to pair, so the run's `in_progress` stays open and times out. In the last 50 check-ins, every timeout sits just after the `ok` of the same run.
- The id now goes in the body (`convex/sentryCron.ts`). My tests had passed the whole time because they read the id from the URL too. They now read only the body, and failed on the old code first.
- I read this in Sentry's public code. The proof is a day on production with no new timeout, and that day has not passed yet.
- A review by another model found two ways the new tests could still pass with an id missing, and that a log call that threw would have stopped the job. With either id taken out again, the tests now fail. The log line moved inside the error handler. My own tests then showed that an error line that threw would still have got out, so that is caught too. A second review, by a third model, found no fault in the code that runs, and four more gaps in the tests, now closed.
- CI now fails when a file in `convex/_generated` is not what Convex generates (`scripts/check-generated.sh`). The first push of the road-user change lacked the generated lines, and no check noticed; I found it before the merge. The same review showed that the new check could pass without having checked anything when run out of order, so it now refuses.

#### A test that cleans up after itself, also when it times out

- Each deploy and each day, a live test saves one story in a judge room and takes it back. The take-back was in a `finally` block. When a Playwright test runs out of its 30 seconds, that block finds the page already closed, so nothing is removed. I made the test time out on a local backend: the old version left the story there, and the new one, with an `afterEach` hook, got `{ removed: true }`.
- It had left nothing on production: all 79 judge-room stories at the Chicago corner read "removed" at 15:18 UTC. A story left there would be private, so no public page shows it or counts it. A stopped job or a crashed browser can still leave one.
- The test still fails when a story that landed cannot be taken back. I checked it with a story that was already gone, and with the device key lost.
- A second live test asks the deployed server to read "A cyclist next to a parked truck turned left from Roosevelt onto Halsted and almost hit me.", and the same sentence with a car. It must answer "A cyclist" and "A car". It saves nothing. With the road-user rule switched off on a local backend, both answers said "A vehicle", and the test failed. No test checked the kind in a saved row either, so a local one now saves both sentences and reads it back.

### 2026-12-20 - b3fbd66

Fixed a false "First here" on real crash records, sent visitors' stories to a corner where they count, and wrote a privacy page that the build checks against the code. Both phone apps now run one save at a time, and support takes email (`src/kernel/movements.ts`, `convex/tallies.ts`, `src/routes/pages/HomePage.tsx`, `src/routes/pages/PrivacyPage.tsx`, `ios/SorryWave/TellSheet.swift`, `android/app/src/main/java/com/stephensookra/sorrywave/Saves.kt`). Convex features: queries, mutations, indexes, static hosting component.

#### "First here" was wrong at two movements, and 21 counts were too low

- A crash record lists every vehicle in it. I counted each crash under one movement only: the first vehicle that could be placed on a street. So a near miss could read "First here" while the other vehicle in a real crash had made that same move. Turning left from the south-east leg of Flatbush at Atlantic said "First here", with three such crashes on file.
- A crash now counts once under each way one of its vehicles moved. One rule does it (`movementFieldsOf` in `src/kernel/movements.ts`). The saved match, the stored counts, the marks on the map and the Proof check all read that rule.
- Of the 27 movements with crashes at Chicago and New York, 21 went up. The largest change is straight from the west on Roosevelt: 88 to 100. Totals per corner did not change, and no Georgia number did: that file has no turn data.
- The tests recount both files with none of the shared code, and an outside review recounted them by itself. All three agree. The live site's old counts matched the "before" numbers exactly.
- That review also found that the count would have broken at a corner with more than 5,461 movements, because the kernel takes that many at once. Ours hold 427 and 717. It now counts in as many loads as it needs.
- The crash report still groups each crash under one movement, because its test needs each crash in one group. It now says why the site's number can be higher.

#### "Tell yours" opened the judge room

- The main button on the home page opened the Chicago judge room, where a saved story adds 0 to the public count. It had done so since I added the button on 2026-12-18, so a visitor who used it told a story that could not count. It now opens Chastain Rd and Frey Rd, beside campus. Judges have their own small link under it.
- In a judge room, the save box said "Show it on the public corner", which was not true there. It now says "Share it in the judge room, outside the public count". The consent wording changed, so new consents are stored as version 2.

#### A privacy page that the build checks

- `/privacy` says what leaves the device, who gets it, what is kept and for how long, and `/support` says how to get help (`src/routes/pages/PrivacyPage.tsx`, `src/routes/pages/SupportPage.tsx`).
- Each sentence on the page has an entry that names the code behind it (`scripts/privacy-evidence.json`). `npm run check:claims` fails when a sentence has no entry, or when the named code is gone.
- Some facts live in a vendor's dashboard, not in code. The page gives the date I read them. AssemblyAI deletes audio and text after 1 day, as set on 2026-12-20; what it got before that can stay for up to 30 days.
- Security reports now go to GitHub's private form. They used to go to a public issue.

#### The README and the judge steps say what the site does

- Match counts crashes in Chicago and New York, and near-miss reports in Georgia. The README said crashes for all four.
- The README said a corner only shows where people went and the month. The public data also gives each story's id, how the person was moving, who else was involved and how they told it.
- The judge steps now name four more things to try with no account: say it aloud, the big screen, texting, and the copied link.
- Proof shows the day Chicago and New York were last checked for new records, next to the day of the first download.

#### One save at a time in the phone apps

- The Convex client keeps a save it could not deliver and sends it again after a reconnect, and the server stores each request as its own story. Both phone apps gave up waiting and turned Save on again, so a second tap while offline could store one story twice, and the first copy had no "Take it back". On an iPhone simulator with a local backend that I froze, the old build stored 2 stories from two taps.
- Each app now holds one open save for the whole app. No sheet can start another until it gets a reply or an error, also after the first sheet is closed (`ios/SorryWave/TellSheet.swift`, `android/app/src/main/java/com/stephensookra/sorrywave/Saves.kt`, `android/app/src/main/java/com/stephensookra/sorrywave/Tell.kt`).
- A story that lands late always shows on its corner with its own "Take it back". A late error says "Save failed. Try again." and turns Save on again.
- Every story saved since the app opened stays on its corner page until it is taken back or the app closes. Before, a second story replaced the first.
- The iOS tests are in `ios/Tests/TellTests.swift`, the Android tests in `SavesTest.kt` and `ReviewSheetTest.kt`. I broke each guard in turn, 8 times on iOS and 11 times on Android, and a test failed every time. Not checked: a real phone with its network off.
- The iPhone app is also ready for its first App Store submission: iPhone only, a privacy manifest that matches what Sentry error reports carry, and links to /privacy and /support from the corner list (`ios/SorryWave/PrivacyInfo.xcprivacy`, `docs/APP-STORE.md`).
- The Android change reaches phones only with a new release.

#### Support by email

- /support now gives an email address as well as GitHub issues, so a person needs no account to ask for help or to take back a story (`src/routes/pages/SupportPage.tsx`).
- /privacy says that this mail arrives in a Gmail inbox, so Google holds it too, with no set end date. Like every sentence there, it has an entry in `scripts/privacy-evidence.json`.
- At 320 px wide with a 20 px browser font, the address made the page 322 px wide, and the header test failed. The address may now break anywhere, as the long links on About and Proof do.

### 2026-12-20 - e440be4

Judges can try the sample in one tap, the match shows before Save, Text it instead says it needs iMessage, and the arrow no longer shows the wrong street for a moment (`src/components/TalkControl.tsx`, `src/components/LoopPanel.tsx`, `src/components/CornerStage.tsx`, `src/components/VoiceArrow.tsx`, `src/components/TextItInstead.tsx`).

#### Text it instead needs iMessage

- Photon's guide for its shared line says to send an iMessage (a blue bubble), not an SMS. An Android phone has no iMessage, so it cannot use the line.
- The panel now says "It works only from iMessage, so not from an Android phone." before it asks for a number. The line it gives reads "Text what happened to <line> from iMessage." The About judge steps and the README say the same (`src/components/TextItInstead.tsx`, `src/routes/pages/AboutPage.tsx`).

#### The match shows before Save

- At Chicago and New York, the arrow that waits for Save lights the crash records that went the same way. A row right above Check your words shows Match and "Same way as N on file". It uses the count a shared link uses, so it says what the saved story will say.
- Save only counts it, and the records stay lit through the land. Georgia's records carry no movement, so nothing shows there before Save.
- The link in the address bar changes only after Save, so Don't save leaves no trace.
- On a phone the drawing stays on screen above the card when the card opens. Browser tests at 390 x 844 and 1440 x 900 check that the arrow, the match row and the card's heading are on screen together before Save (`src/components/LoopPanel.tsx`, `src/components/CornerStage.tsx`, `src/components/ConsentSheet.tsx`).
- An outside review of the first version found five medium and two low problems. Six were fixed, each with a test. The seventh asked to change "First here" for a movement with no records, which already matches what a saved story and a shared link say, so it stayed. A second review found nothing medium or worse.

#### Try the sample, in one tap

- The judge room's start row has Try the sample beside Type it. One tap fills the typed box with the corner's sample and draws it. At Chicago and New York the street question then opens with focus on a street. The About judge steps and the README say to tap it (`src/components/TalkControl.tsx`, `src/components/LoopPanel.tsx`).
- The button waits only for the corner's streets and words. If the first download of the street drawing failed, a tap loads it again, and the loop says "The corner is loading. The arrow draws when it is ready." Changing the words drops a telling that is waiting, so the box and the arrow never tell two stories.
- Review found two problems before this shipped: a tap before the corner loaded lost the drawing, and starting from the years view lost keyboard focus. Each now has a test that failed first.

#### The arrow showed the other street for 0.2 s

- In the judge room, after Try the sample, a tap on From the west on Roosevelt Rd showed the other option's arrow, from the east turning south, for about 0.2 s before the chosen one. A frame-by-frame look at the demo film at 60 fps caught it.
- The arrow matched the paths on screen to the next ones by their place in a list. The street question drew east, then west; choosing west left one arrow, which started from the first place, the east drawing. Arrows are now matched by the street they come from and the street they leave by (`src/components/VoiceArrow.tsx`).
- A second case was older: after a Save, the next telling on the same page grew its arrow out of the saved arrow. A new telling now grows each arrow from its own start.
- Two browser tests record every painted frame: one after the street tap, one after a Save and then Try the sample. Both failed on the old code. In the first, 9 frames slid from the east drawing to the west one.
- My first fix stopped a running motion when an arrow landed. That dropped the motion from the page's timing probe, and the timing test failed with 2 of the 3 loop motions. The fix now finishes the motion instead.
- The timing test counted any arrow motion that had ended, even one from before the tap. It now counts only one that starts after the tap, and a planted fault that drops the tap's motion fails it every time (`e2e/loop-page.ts`).

### 2026-12-20 - 49e50c7

The 1:50 demo film is public on YouTube: [Sorry Wave: your near miss, on the real corner](https://youtu.be/MX6D5hiVt-U).

#### The demo film

- I filmed it on the live site, in the judge room. The web takes ran on cb67fe5 and e984fff, and nothing from them was kept public.
- The README links it from its top line and from the film's thumbnail (`docs/images/writeup/film-thumb.jpg`).

#### How things stand on 2026-12-20

The entries above are history, oldest first; an older entry can describe something that has changed since. This is how things stand now:
- Five GitHub workflows (android, ci, deploy, ios, live) with 16 jobs and 29 `uses:` steps, each pinned to a digest. Older entries count fewer workflows and jobs.
- Text it instead (Photon) is on in production, from iMessage only, voice notes texted to the line included.
- In the judge room, Try the sample fills in the corner's sample and draws it in one tap. At Chicago and New York the match shows before Save.
- The 1:50 demo film is public at https://youtu.be/MX6D5hiVt-U.
- The street check through AssemblyAI's LLM Gateway is on in production. It reserves its cost against the same daily cap as speech.
- `npm run seed:prod -- --deployment moonlit-salmon-276` loads the corner snapshots into production.
- A saved story can be taken back from the page right after it saves. A story saved by text is taken back by replying TAKE BACK with the number its Saved message gives.
- In both phone apps only one save runs at a time, and a story that saves late still shows on its corner with "Take it back".
- Each corner's Stories tab lists its published public stories, newest first, with the month and the arrow but never the words.
- In production the corner clerk runs as a WorkOS Agent Auth agent (`SW_CLERK_MODE=agent`) in the WorkOS staging (test) environment, since 2026-12-17. `SW_CLERK_MODE=workos` falls back to the organization API key.
- The partner counts in `docs/FACTS.md` come from `npm run facts`, which reads the shipped code: imports, and calls to each partner's hosts.
- The grammar was tuned on set B's own comments, so set B now measures the tuning. Held-out set B2, drawn and labelled before the tuning and scored once with each grammar, is the score to quote, and /proof leads with it.
- "See the years" has an optional crash-density haze, off until someone ticks "Where crash reports pile up". It shows where records cluster and rates nothing; older entries that say "no heatmap" predate it.
- The Convex project is sorry-wave: production is the deployment moonlit-salmon-276 and development is whimsical-owl-605.
- Six crons run: the clerk sweep, the Photon sweep, the voice-note sweep, the daily Mastra scoring run, the daily presence sweep and the daily crash-record refresh.
- Visitors do not sign in. `assemblyai-stt-3-7-realtime` hears a spoken story and `assemblyai-stt-3-7` hears a voice note texted to the line. `gemini-2.5-flash-lite`, through AssemblyAI's LLM Gateway, suggests the street a voice telling came along, on the live site since 2026-12-16 (`SW_GATEWAY=1`).
- The starter was created at 2026-12-15T19:27:23Z, before the first commit, f2b0270.

What each partner does, in detail:
- **Convex:** schema with indexes; public queries for the corner, its live count, the proof page and the clerk feed; mutations and actions for rooms, accounts, speech tokens and the clerk; HTTP actions under `/api` (health, proof, stats, corners, clerk); a cron for the clerk sweep and scheduled functions for room expiry, word clearing and clerk retries; realtime queries keep every open screen's count and the second screen live; the native iOS (SwiftUI) and Android (Compose) apps subscribe to the same queries and call the same mutations and token action through the Convex mobile clients; the static-hosting component serves the site and the rate-limiter component caps the writes and paid calls a visitor can repeat (`convex/schema.ts`, `convex/corners.ts`, `convex/rooms.ts`, `convex/accounts.ts`, `convex/clerk.ts`, `convex/http.ts`, `convex/crons.ts`, `convex/limits.ts`, `convex/convex.config.ts`, `src/components/CornerLoop.tsx`, `ios/SorryWave/ConvexStore.swift`, `android/app/src/main/java/com/stephensookra/sorrywave/ConvexRepository.kt`, `scripts/deploy.sh`)
- **WorkOS:** the corner clerk is a WorkOS Agent Auth agent. Each scheduled run mints its own autonomous token with `agents.mintToken`, WorkOS validates it at the blueprint's `tokens/validate` endpoint and returns its permissions (`story:scrub`, `story:publish`, `story:takedown`), the run records each step with `auditLogs.createEvent` under the agent's id, and then asks WorkOS to revoke its session with `agents.revokeInstanceSession`, all in the WorkOS staging (test) environment. The HTTP routes validate a presented agent token the same way. In the fallback mode the clerk checks an organization API key with `apiKeys.createValidation`. /proof shows the feed, and on demand a live revoke and a scrub-only agent refused (`convex/clerk.ts`, `convex/clerkData.ts`, `src/routes/pages/ProofPage.tsx`)
- **Photon:** Text it instead. The corner page asks for a number or iMessage email and `assignments.create` gives a shared iMessage line (`convex/photonSeats.ts`). Our own webhook route checks Photon's signature with `verifyWebhook`, keeps only ids and scrubbed words, and hands the cleaned message to the `@photon-ai/convex` component's queue (`convex/photonWebhook.ts`, `convex/photonData.ts`). Each turn reads the words with the same grammar as the site, texts back what it read and asks for YES; YES saves through `rooms.open` and `accounts.addFromThread`, the internal twin of the site's `accounts.add`, with engine `thread` and no words (`convex/photonTurn.ts`). Seats are stored as an HMAC of the number; STOP and a regular sweep release them. A voice note's audio is fetched from Photon with `downloadAttachment` into memory only, after the thread has been sent the consent line, and heard by AssemblyAI (`convex/photonVoice.ts`). Off unless `SW_PHOTON=1`.
- **AssemblyAI:** streaming speech-to-text in the browser through the `assemblyai/streaming` SDK; a Convex action mints a short-lived token so the API key stays on the server, and paid sessions are capped per minute, per day and by `SW_DAILY_USD_CAP` dollars a day; /proof shows the day's sessions and their worst-case charge against that cap; a second read of the street through the LLM Gateway, kept only when every word it quotes was said, is scored item by item on set B on /proof, and in the voice loop it only marks the streets on the picker while the person taps one; voice notes texted to the line go to the pre-recorded API with the corners' street names as keyterms, are billed only up to their end point, are charged against the same daily cap, and Sorry Wave asks AssemblyAI to delete each transcript, and the audio with it, once read (`convex/photonVoice.ts`, `convex/speech.ts`, `convex/limits.ts`, `src/speech/stream.ts`, `src/speech/turns.ts`, `convex/gateway.ts`, `convex/parse/gatewayCheck.ts`, `scripts/evals/run_gateway.ts`, `src/routes/pages/ProofPage.tsx`, `src/components/LoopPanel.tsx`)
- **Sentry:** browser SDK with an error boundary and React 19 error hooks, on in production builds (`src/sentry.ts`, `src/main.tsx`, `.env.production`); release set to the commit SHA, hidden source maps uploaded and then removed before upload to hosting (`scripts/deploy.sh`, `scripts/sentry-sourcemaps.sh`); an uptime monitor checks `/api/health`; the clerk sweep cron reports each run to a `clerk-sweep` cron monitor through HTTP check-ins, and the monitor's schedule is set from code (`convex/sentryCron.ts`, `convex/crons.ts`)
- **Revyl (testing only):** the iOS simulator build and the Android debug and signed release builds ran on Revyl cloud devices against the production Convex deployment. Every run's link and what it showed are in `ios/NOTES.md` and `android/NOTES.md`. Revyl ships no product code, so it is not in the Partner stack.

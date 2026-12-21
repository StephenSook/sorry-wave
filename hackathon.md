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
- **Last updated:** 2026-12-21T05:47:46Z

## Partner evidence

- **Convex:** database, functions, realtime updates, scheduling and hosting for the site, and the same functions behind the native iOS and Android apps (`convex/schema.ts`, `convex/corners.ts`, `convex/rooms.ts`, `convex/accounts.ts`, `convex/clerk.ts`, `convex/http.ts`, `convex/crons.ts`, `convex/limits.ts`, `convex/convex.config.ts`, `src/components/CornerLoop.tsx`, `ios/SorryWave/ConvexStore.swift`, `android/app/src/main/java/com/stephensookra/sorrywave/ConvexRepository.kt`, `scripts/deploy.sh`)
- **WorkOS:** Agent Auth for the corner clerk: each run mints its own agent token, WorkOS checks its permissions and the run writes WorkOS audit log events, in the WorkOS staging (test) environment (`convex/clerk.ts`, `convex/clerkData.ts`, `src/routes/pages/ProofPage.tsx`)
- **Photon:** Text it instead: a person tells a story over iMessage, by text or voice note, and confirms it with YES (`convex/photonSeats.ts`, `convex/photonWebhook.ts`, `convex/photonData.ts`, `convex/photonTurn.ts`, `convex/photonVoice.ts`)
- **Mastra:** a daily workflow scores our street and movement reading over generated speech, shown on /proof (`convex/mastraEvalRun.ts`, `convex/mastraEvals.ts`, `convex/mastraStorage.ts`, `convex/crons.ts`, `src/routes/pages/ProofPage.tsx`)
- **AssemblyAI:** streaming speech-to-text for a spoken story, pre-recorded speech-to-text for a texted voice note, and a street suggestion through the LLM Gateway (`convex/photonVoice.ts`, `convex/speech.ts`, `convex/limits.ts`, `src/speech/stream.ts`, `src/speech/turns.ts`, `convex/gateway.ts`, `convex/parse/gatewayCheck.ts`, `scripts/evals/run_gateway.ts`, `src/routes/pages/ProofPage.tsx`, `src/components/LoopPanel.tsx`)
- **Entire:** build tooling: coding sessions are recorded as checkpoints in a separate private repository; public commits carry an `Entire-Checkpoint` id (`.entire/settings.json`)
- **Sentry:** browser errors, releases with source maps, an uptime monitor and a cron monitor on the clerk sweep (`src/sentry.ts`, `src/main.tsx`, `.env.production`, `scripts/deploy.sh`, `scripts/sentry-sourcemaps.sh`, `convex/sentryCron.ts`, `convex/crons.ts`)

## Log

Each session in short, oldest first. The full notes are in [docs/BUILD-LOG.md](docs/BUILD-LOG.md).

### 2026-12-16 - 2fcf4a0

A person can say what happened and see it land as an arrow on the real corner. It works on a phone with no sign-in, and a second screen follows it live. Chastain Rd and Frey Rd, the corner by campus, shows its 226 Georgia crash records on file as of 2026-12-16 on the live site; `SW_GDOT_PUBLIC` is the kill switch that can hide Georgia's rows (`convex/parse/grammar.ts`, `src/kernel/place.ts`, `convex/rooms.ts`, `convex/accounts.ts`, `convex/corners.ts`, `convex/speech.ts`). Convex features: schema, indexes, queries, mutations, actions, HTTP actions, realtime queries, static hosting and rate limiter components. Also set up CI and its guards.

### 2026-12-16 - c6487ad

A person can tell a story in the native iPhone and Android apps, and look back through every crash on file in the years view. A shared story is published only after the corner clerk, its WorkOS permission checked, has scrubbed it. /proof shows the day's voice spend, and Sentry watches the clerk's sweep (`ios/SorryWave/ConvexStore.swift`, `src/machine/TimeMachine.tsx`, `convex/clerk.ts`, `convex/sentryCron.ts`). Convex features: crons, scheduled functions.

### 2026-12-16 - 57b7cb7

A person can tell a story from iMessage, by text or voice note, and save it with YES. A model can suggest the street while the person still picks it, and /proof scores it against our own grammar (`convex/photonTurn.ts`, `convex/photonVoice.ts`, `convex/gateway.ts`). Convex features: HTTP actions, scheduled functions, crons, Photon component.

### 2026-12-17 - f66605e

A person can take a saved story back from the page. The first real texts worked end to end, and the clerk became a WorkOS Agent Auth agent in the WorkOS staging (test) environment (`convex/accounts.ts`, `convex/clerk.ts`, `convex/photonData.ts`).

### 2026-12-18 - 09dfe48

A person can take a texted story back by its number, find the nearest corner from a point on the map, and see how many screens have a corner open now. A daily Mastra workflow scores our street and movement reading, shown on /proof (`convex/photonText.ts`, `convex/geo.ts`, `convex/presence.ts`, `convex/mastraEvalRun.ts`). Convex features: Node actions, geospatial and presence components.

### 2026-12-18 - 3602b1b

The Stories tab lists a corner's real stories by movement and month. A person's words are not public, even when the story is, with one exception: in a judge room, anyone with the link to its Big screen sees the words while the story is told (`convex/stories.ts`, `convex/parse/scrub.ts`, `convex/publicWords.test.ts`). Convex features: indexes, paginated queries.

### 2026-12-18 - a2e7953

The grammar reads more ways of telling a story, and /proof leads with its score on held-out comments. Pages load a corner's crash records once per visit (`convex/parse/lexicon.ts`, `convex/tallies.ts`, `src/corner/usePile.ts`). Convex features: queries, mutations, realtime queries.

### 2026-12-19 - 4f6d6db

The phone apps show what we read and ask the person to confirm it before a save, and a reading names the vehicle that was said (`convex/accounts.ts`, `convex/photonText.ts`, `convex/parse/lexicon.ts`). Convex features: queries.

### 2026-12-19 - bdfd11f

The Android app opens corners again, and a test now holds the server to what the shipped apps read (`convex/corners.ts`, `convex/nativeContract.test.ts`).

### 2026-12-20 - 6ef1394

New crash records for Chicago and New York arrive in a daily job, and every count says its day (`convex/recordsRefresh.ts`, `convex/parse/roadUsers.ts`). Convex features: crons, actions, mutations.

### 2026-12-20 - 69b9572

The daily crash-record job passed its first production run. Each clerk check-in now sends its id where Sentry reads it, after most timeouts shown there proved false. A day later Sentry still showed one new timeout, which is open (`convex/sentryCron.ts`, `e2e-live/refresh.spec.ts`).

### 2026-12-20 - b3fbd66

"First here" no longer shows where a crash on file went the same way, Tell yours on the home page opens a corner where stories count, and a privacy page says what is kept. The phone apps run a single save at a time (`src/kernel/movements.ts`, `convex/tallies.ts`, `src/routes/pages/PrivacyPage.tsx`, `ios/SorryWave/TellSheet.swift`). Convex features: queries, mutations, indexes.

### 2026-12-21 - 49e50c7

Judges can try the sample with a single tap, and the match shows before Save. The [demo film](https://youtu.be/MX6D5hiVt-U) is public (`src/components/TalkControl.tsx`, `src/components/LoopPanel.tsx`).

### 2026-12-21 - cbba820

The signed Android app is on GitHub Releases, and it says "near-miss reports" instead of "neighbors". The iPhone app is with Apple for review. CI on `cbba820` passed 2,965 unit tests and an end-to-end suite of 155 (`android/app/src/main/java/com/stephensookra/sorrywave/MainActivity.kt`, `README.md`).

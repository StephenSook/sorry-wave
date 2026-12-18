# Sorry Wave facts

Run `npm run facts` to update both files. Run `npm run facts -- --check` and `npm run check:facts` to check them.

MEASURED values come from a local calculation. SOURCED values come from the named field. NOT VERIFIED entries quote existing copy without supporting results.

Partner counts include each shipped file once per partner, including type imports and CLI calls. They do not measure live requests.

- **Snapshot corners**: 4 (MEASURED). `data/corners/*.json file count`

- **Routed corners**: 4 (MEASURED). `src/routes/corners.ts CORNER_SLUGS length`

- **chi-halsted-roosevelt crash records**: 384 (MEASURED). `data/snapshots/chi-halsted-roosevelt/records.json rows with hypot(x, y) <= data/snapshots/chi-halsted-roosevelt/manifest.json radius_m`

- **chi-halsted-roosevelt radius (m)**: 40 (SOURCED). `data/snapshots/chi-halsted-roosevelt/manifest.json radius_m`

- **chi-halsted-roosevelt first date**: 2015-08-29 (SOURCED). `data/snapshots/chi-halsted-roosevelt/manifest.json window_start`

- **chi-halsted-roosevelt last date**: 2026-11-18 (SOURCED). `data/snapshots/chi-halsted-roosevelt/manifest.json window_end`

- **ga-chastain-frey crash records**: 226 (SOURCED). `data/snapshots/ga-chastain-frey/manifest.json row_count (private rows)`

- **ga-chastain-frey radius (m)**: 40 (SOURCED). `data/snapshots/ga-chastain-frey/manifest.json radius_m`

- **ga-chastain-frey first date**: 2021-01-13 (SOURCED). `data/snapshots/ga-chastain-frey/manifest.json window_start`

- **ga-chastain-frey last date**: 2025-12-20 (SOURCED). `data/snapshots/ga-chastain-frey/manifest.json window_end`

- **ga-frey-skipspann crash records**: 98 (SOURCED). `data/snapshots/ga-frey-skipspann/manifest.json row_count (private rows)`

- **ga-frey-skipspann radius (m)**: 40 (SOURCED). `data/snapshots/ga-frey-skipspann/manifest.json radius_m`

- **ga-frey-skipspann first date**: 2021-02-04 (SOURCED). `data/snapshots/ga-frey-skipspann/manifest.json window_start`

- **ga-frey-skipspann last date**: 2025-12-18 (SOURCED). `data/snapshots/ga-frey-skipspann/manifest.json window_end`

- **nyc-atlantic-flatbush crash records**: 674 (MEASURED). `data/snapshots/nyc-atlantic-flatbush/records.json rows with hypot(x, y) <= data/snapshots/nyc-atlantic-flatbush/manifest.json radius_m`

- **nyc-atlantic-flatbush radius (m)**: 40 (SOURCED). `data/snapshots/nyc-atlantic-flatbush/manifest.json radius_m`

- **nyc-atlantic-flatbush first date**: 2012-07-03 (SOURCED). `data/snapshots/nyc-atlantic-flatbush/manifest.json window_start`

- **nyc-atlantic-flatbush last date**: 2026-12-04 (SOURCED). `data/snapshots/nyc-atlantic-flatbush/manifest.json window_end`

- **Generated speech, not human recordings: takes**: 228 (MEASURED). `fixtures/speech/*.json rows count`

- **Generated speech, not human recordings: voices**: 19 (MEASURED). `fixtures/speech/*.json rows distinct voice`

- **Generated speech, not human recordings: right movement**: 228 (MEASURED). `fixtures/speech/*.json rows where convex/parse/grammar.ts parseFinal(heard, CORNER_LEXICONS[corner]).movement equals expect`

- **Generated speech, not human recordings: noisy takes**: 114 (MEASURED). `fixtures/speech/*.json rows where noise is true`

- **Set B labels**: labelled blind by two AI models, Codex and Claude, which agreed on 282 of 300; a third Claude read settled the other 18 (SOURCED). `data/evals/setB/result.json labelStatus`

- **Set B sample size**: 300 (SOURCED). `data/evals/setB/result.json sampleSize`

- **Set B labels both passes agreed on**: 282 (SOURCED). `data/evals/setB/manifest.json passes.agreement.kind`

- **Set B labels settled by a third read**: 18 (SOURCED). `data/evals/setB/manifest.json passes.adjudicated`

- **Set B comments with a movement**: 31 (SOURCED). `data/evals/setB/result.json n`

- **Set B drawn right (approach street and movement)**: 7 (SOURCED). `data/evals/setB/result.json right`

- **Set B refusals**: 16 (SOURCED). `data/evals/setB/result.json refusals`

- **Set B wrong answers**: 8 (SOURCED). `data/evals/setB/result.json wrong`

- **Set B Wilson confidence (%)**: 95 (SOURCED). `data/evals/setB/result.json confidence`

- **Set B lower bound (%)**: 11.4 (MEASURED). `data/evals/setB/result.json lo as a percent`

- **Set B upper bound (%)**: 39.8 (MEASURED). `data/evals/setB/result.json hi as a percent`

- **Set B comments with no movement**: 269 (SOURCED). `data/evals/setB/result.json noneN`

- **Set B arrows drawn on comments with no movement**: 29 (SOURCED). `data/evals/setB/result.json falseDraws`

- **Set B false draw lower bound (%)**: 7.6 (MEASURED). `data/evals/setB/result.json falseLo as a percent`

- **Set B false draw upper bound (%)**: 15.1 (MEASURED). `data/evals/setB/result.json falseHi as a percent`

- **Set B sha256**: 5f62dc9a11c20f37b0645cc1e01ecbdcd7fb2f7484c3baaf3578f01c57c2c7ea (SOURCED). `data/evals/setB/result.json sha256`

- **Model check on set B: model**: gemini-2.5-flash-lite (SOURCED). `data/evals/gateway/setB-result.json model`

- **Model check on set B: runs**: 1 (SOURCED). `data/evals/gateway/setB-result.json runs`

- **Model check on set B: answers changed**: 5 (SOURCED). `data/evals/gateway/setB-result.json disagreement.changed`

- **Model check on set B: changed to right**: 4 (MEASURED). `data/evals/gateway/setB-result.json disagreement.fixedFromRefused + fixedFromWrong`

- **Model check on set B: changed from right to wrong**: 0 (SOURCED). `data/evals/gateway/setB-result.json disagreement.broke`

- **Model check on set B: arrows added with no movement**: 0 (SOURCED). `data/evals/gateway/setB-result.json disagreement.falseDrawsAdded`

- **Model check on set B: drawn right**: 11 (SOURCED). `data/evals/gateway/setB-result.json withModel.right`

- **Model check on set B: lower bound (%)**: 21.1 (MEASURED). `data/evals/gateway/setB-result.json withModel.lo as a percent`

- **Model check on set B: upper bound (%)**: 53.1 (MEASURED). `data/evals/gateway/setB-result.json withModel.hi as a percent`

- **Model check call time on the dev set: calls timed**: 228 (SOURCED). `data/evals/gateway/dev-result.json latency.measured`

- **Model check call time on the dev set: median (ms)**: 884 (SOURCED). `data/evals/gateway/dev-result.json latency.p50Ms`

- **Model check call time on the dev set: percentile reported**: 95 (SOURCED). `scripts/evals/run_gateway.ts latencyOf p95Ms`

- **Model check call time on the dev set: 95th percentile (ms)**: 1287 (SOURCED). `data/evals/gateway/dev-result.json latency.p95Ms`

- **Model check call time on the dev set: slowest (ms)**: 1939 (SOURCED). `data/evals/gateway/dev-result.json latency.maxMs`

- **Model check call time on the dev set: over the site's wait**: 0 (SOURCED). `data/evals/gateway/dev-result.json latency.overTimeout`

- **Model check call time on the dev set: site's wait (ms)**: 2000 (SOURCED). `data/evals/gateway/dev-result.json latency.timeoutMs`

- **Convex files**: 53 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/accounts.ts`
  - `convex/clerk.ts`
  - `convex/clerkData.ts`
  - `convex/convex.config.ts`
  - `convex/cornerWork.ts`
  - `convex/corners.ts`
  - `convex/crons.ts`
  - `convex/gateway.ts`
  - `convex/geo.ts`
  - `convex/health.ts`
  - `convex/http.ts`
  - `convex/kernel.ts`
  - `convex/limits.ts`
  - `convex/mastraEvalRun.ts`
  - `convex/mastraEvals.ts`
  - `convex/mastraStorage.ts`
  - `convex/models.ts`
  - `convex/photon.ts`
  - `convex/photonData.ts`
  - `convex/photonSeats.ts`
  - `convex/photonTurn.ts`
  - `convex/photonVoice.ts`
  - `convex/photonWebhook.ts`
  - `convex/presence.ts`
  - `convex/proof.ts`
  - `convex/rooms.ts`
  - `convex/schema.ts`
  - `convex/seed.ts`
  - `convex/sentryCron.ts`
  - `convex/speech.ts`
  - `convex/stories.ts`
  - `convex/timings.ts`
  - `convex/wordsRescrub.ts`
  - `scripts/deploy.sh`
  - `scripts/local-firecrawl-key.sh`
  - `scripts/seed-core.mjs`
  - `src/App.tsx`
  - `src/components/CornerLoop.tsx`
  - `src/components/CornerStage.tsx`
  - `src/components/CornerWorkRows.tsx`
  - `src/components/HereNow.tsx`
  - `src/components/HomeCorner.tsx`
  - `src/components/LoopPanel.tsx`
  - `src/components/NearestMap.tsx`
  - `src/components/RoomScreen.tsx`
  - `src/components/TextItInstead.tsx`
  - `src/machine/useHistory.ts`
  - `src/main.tsx`
  - `src/room/useRoomClient.ts`
  - `src/routes/pages/AboutPage.tsx`
  - `src/routes/pages/ProofPage.tsx`
  - `src/routes/pages/StoryList.tsx`
  - `src/routes/pages/storyWords.ts`

- **AssemblyAI files**: 6 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/gateway.ts`
  - `convex/photonVoice.ts`
  - `convex/speech.ts`
  - `scripts/evals/run_gateway.ts`
  - `src/speech/stream.ts`
  - `src/speech/turns.ts`

- **Sentry files**: 9 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `scripts/sentry-sourcemaps.sh`
  - `src/components/Feedback.tsx`
  - `src/feedback.ts`
  - `src/main.tsx`
  - `src/replay.ts`
  - `src/sentry.ts`
  - `src/speech/stream.ts`
  - `src/speech/trace.ts`
  - `src/telemetry.ts`

- **WorkOS files**: 1 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/clerk.ts`

- **Photon files**: 4 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/convex.config.ts`
  - `convex/photon.ts`
  - `convex/photonSeats.ts`
  - `convex/photonWebhook.ts`

- **Mastra files**: 3 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/mastraEvalRun.ts`
  - `convex/mastraStorage.ts`
  - `convex/schema.ts`

- **Firecrawl files**: 2 (MEASURED). `npm run facts (scripts/check-claims.mjs isShipped, scripts/facts.mjs partnerUses)`
  - `convex/convex.config.ts`
  - `convex/cornerWork.ts`

- **Documented guards with selftests**: 5 (MEASURED). `README.md check commands matched to package.json scripts and .github/workflows/ci.yml --selftest steps`

- **Self-hosted typefaces**: 2 (MEASURED). `src/styles/fonts.css Fontsource URLs`

- **Health internal actions**: 1 (MEASURED). `convex/health.ts internalAction declarations`

- **Browser image digests**: 1 (MEASURED). `.github/workflows/{ci,live,deploy}.yml distinct image digests`

- **Deploy secrets**: 2 (MEASURED). `.github/workflows/deploy.yml distinct secret references`

- **Minimum hashed asset cache (years)**: 1 (MEASURED). `e2e-live/smoke.spec.ts minimum max-age in seconds divided by seconds in a 365-day year`

- **Allowed console errors**: 0 (MEASURED). `e2e-live/smoke.spec.ts expected errors array length`

- **Missing page label**: 404 (SOURCED). `src/routes/pages/NotFoundPage.tsx Eyebrow`

- **Reported apt mirror status**: 403 (SOURCED). `scripts/check-workflows.mjs apt mirror comment (no run log)`

- **Browser runner user**: 1001 (SOURCED). `scripts/check-workflows.mjs RUNNER_UID`

- **Browser workflow violations in the selftest**: 17 (MEASURED). `scripts/check-workflows.mjs selftest browser cases with shouldPass false`

- **Live smoke width (px), case 1**: 390 (SOURCED). `e2e-live/smoke.spec.ts width loop`

- **Live smoke width (px), case 2**: 1360 (SOURCED). `e2e-live/smoke.spec.ts width loop`

- **Registered Convex components**: 6 (MEASURED). `convex/convex.config.ts app.use calls`

- **GitHub workflows**: 5 (MEASURED). `.github/workflows/*.yml and *.yaml file count`

- **Workflow jobs**: 15 (MEASURED). `.github/workflows top-level jobs`

- **Pinned workflow steps**: 27 (MEASURED). `.github/workflows uses: steps, each pinned to a digest`

- **No saved mutation run**: 2 planted in the real files (NOT VERIFIED). `hackathon.md`

- **No matching deploy test report**: 10 planted violations, each caught (NOT VERIFIED). `hackathon.md`

- **No saved live run**: passes 3 of 3 on the live URL (NOT VERIFIED). `hackathon.md`

- **No saved control run**: fails 2 of 3 against a deployment with no site (NOT VERIFIED). `hackathon.md`

- **The starter home spec contains a browser test and an HTTP test**: one Playwright smoke test (NOT VERIFIED). `hackathon.md`

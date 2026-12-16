# Where a report goes

The current page asks the backend for health status (`src/App.tsx:31-34`).
I found no screen that starts a voice session or saves a story. The streaming
module exports `startSpeech` (`src/speech/stream.ts:307`). Only tests call it
in this checkout. The paths below describe what the code does when called.

## AssemblyAI streaming

1. The browser asks for a mono microphone and opens it before requesting a token
   (`src/speech/stream.ts:155-160,483-516`).
2. The token action accepts a device key hash. It sends the service key, access
   limits and session settings to the token endpoint. The request body omits
   the device hash, recording and transcript. The caller gets a short-lived token
   (`convex/speech.ts:12-16,107-145,153-164`).
3. The browser gives the streaming client that token, a model and a list of
   prompt words. It sends 16 kHz mono audio, including up to three seconds
   buffered during connection, directly to the speech service
   (`src/speech/stream.ts:17-24,145-151,359,426,521-527,562-579`).
4. Recognized words travel back to the browser. The reducer holds partial and
   final turns in memory (`src/speech/stream.ts:539-541`,
   `src/speech/turns.ts:111-123,158-162`). This path does not send the returned
   transcript back as a second upload.

See [AssemblyAI documentation](https://www.assemblyai.com/docs).

## Convex rows

- The browser connects through the provider in `src/main.tsx:23-31`.
  The server hosts the site and registers the rate limiter
  (`convex/convex.config.ts:8-10`).
- For a token request, the limiter uses the supplied hash as a device key and
  updates usage counters (`convex/speech.ts:84-108,127-132`). It receives no audio.
- Seed operations write street corners and crash records
  (`convex/seed.ts:254,364,440-457`, `convex/schema.ts:63-124`).
  These are separate from a visitor's report.
- The scrub removes names as best it can. The person always sees the exact text and can remove any word before saving.
- The schema allows live words, a device key hash, movement details, a month,
  optional saved words and consent choices (`convex/schema.ts:126-133,148-185`).
  I found no current app mutation writing those room, account or consent rows.
  A schema alone gives no guarantee about deletion, consent or future storage.

See [Convex documentation](https://docs.convex.dev/).

## Sentry

The browser starts Sentry only when a DSN is set (`src/main.tsx`, `src/sentry.ts`).
**Replay is off in production pending the browser test.** With Replay enabled,
Sentry receives ids, timings, error frames and, on error only, a fully masked
replay. It never receives a person's words or audio.

- **Errors.** `src/sentry.ts` replaces the message with "Browser error". It keeps
  only entry script locations, ids and build metadata. It drops breadcrumbs,
  attachments and request details. Release information and source maps travel
  separately through `scripts/deploy.sh` and `scripts/sentry-sourcemaps.sh`.
- **Traces.** `src/telemetry.ts` lists the allowed names and values. In
  `src/sentry.ts`, both span and transaction filters rebuild the data. Unknown
  names become `other`. The browser sends no trace headers to other services.
  `src/speech/stream.ts` and `src/speech/trace.ts` time a voice attempt and the
  first partial and final turns after connection. The trace can also time parsing
  and saving when a caller runs those steps.
- **Timings for /proof.** "computed here, also sent to Sentry" means the browser
  sends the same durations separately to Convex and to Sentry when configured.
  `src/main.tsx` sends only a fixed name and milliseconds to `timings.record`.
  `convex/timings.ts` computes the median (p50) and count (n) for the latest
  256 accepted samples per name. No samples gives a null median.
  `convex/schema.ts` restricts names and `convex/limits.ts` caps writes.
  Anonymous visitors supply these samples. The counts can differ from Sentry's.
- **Feedback.** `src/components/Feedback.tsx` offers three choices in the home
  footer. `src/feedback.ts` loads the integration on demand. `src/sentry.ts`
  keeps a choice tag and the fixed message "Feedback". It removes contact
  details, screenshots and page URLs.
- **Logs.** `src/speech/stream.ts` reports token refusals from the browser.
  `src/sentry.ts` keeps only a fixed log label and a refusal code. The Convex
  speech action has no Sentry client.
- **Replay.** `REPLAY_ENABLED` in `src/sentry.ts` selects the test build only.
  `src/replay.ts` masks text and inputs, blocks media and disables network
  bodies. The transport strips URLs, styles and DOM attributes. It drops
  recording segments without error ids. `e2e/sentry-replay.spec.ts` intercepts
  a fake ingest address and checks for a masked input update and no planted
  phrase. Run this check before enabling Replay in production.

See [Sentry documentation](https://docs.sentry.io/).

## Identity

This build does not send identity to WorkOS. I found no client, SDK import
or API call in the frontend or backend. The app mounts a backend provider
without a sign-in provider (`src/main.tsx:23-35`, `package.json:34-44`).
The device key hash above can still link token requests.

Identity service terms page not checked.

## Limits of this review

The documentation links are starting points. This was an offline source review.
Vendor terms page not checked for any service. I did not verify retention,
training, network logs, account settings or the deployed build.

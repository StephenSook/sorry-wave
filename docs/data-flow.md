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
- The schema allows live words, a device key hash, movement details, a month,
  optional saved words and consent choices (`convex/schema.ts:126-133,148-185`).
  I found no current app mutation writing those room, account or consent rows.
  A schema alone gives no guarantee about deletion, consent or future storage.

See [Convex documentation](https://docs.convex.dev/).

## Sentry errors

The browser starts error reporting only with a DSN, the address for sending
events (`src/main.tsx:9,16-20,27`, `src/sentry.ts:12-24`). I found no server
initialization or error forwarding in the backend source. The speech action
logs configuration errors, response status or error kind locally on the server
(`convex/speech.ts:117-124,148-167`).

- The browser drops breadcrumbs and logs, including console text and socket
  URLs (`src/sentry.ts:25-28`). It removes the transaction name from trace
  headers (`src/sentry.ts:63-66`).
- Before sending an error, the browser removes attachments and builds a fresh
  report. It keeps event metadata, release and environment, a fixed error label
  and matching entry script locations. It discards error text, request details,
  arbitrary fields and source context (`src/sentry.ts:5-9,29-61`). This costs
  diagnostic detail. The app sends neither transcript text nor audio through this hook. The SDK can also send its own envelope metadata.
- Session Replay is off. There is no recorder to mask text or block media.
  I could not verify masking or media blocking for an enabled recorder.
  The test checks that the client has no Replay integration
  (`src/sentry.test.ts:132-137`).
- An in-memory transport checks actual serialized reports, including a test
  audio attachment and unregistered speech. It requires a script location to
  survive (`src/sentry.test.ts:8-21,91-130`). No live traffic was inspected.
- The deploy script sends release information and build source maps separately
  (`scripts/deploy.sh:20-36`, `scripts/sentry-sourcemaps.sh:28-41`).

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

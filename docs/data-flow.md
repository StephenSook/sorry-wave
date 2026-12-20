# Where a report goes

A person can tell a story without signing in. Saving it and publishing it are separate steps.

## AssemblyAI streaming

1. Before the microphone starts, a line under the talk button says the voice goes to
   AssemblyAI and links to /about#words (`src/components/TalkControl.tsx`).
2. The browser asks for a mono microphone and opens it before requesting a token
   (`src/speech/stream.ts:155-160,483-516`).
3. The token action accepts a device key hash. It sends the service key, access
   limits and session settings to the token endpoint. The request body omits
   the device hash, recording and transcript. The caller gets a short-lived token
   (`convex/speech.ts:12-16,107-145,153-164`).
4. The browser gives the streaming client that token, a model and a list of
   prompt words. It sends 16 kHz mono audio, including up to three seconds
   buffered during connection, directly to the speech service
   (`src/speech/stream.ts:17-24,145-151,359,426,521-527,562-579`).
5. The account is opted out of AssemblyAI's Model Improvement Program (the Data
   Controls switch, read 2026-12-16). AssemblyAI's terms say an opted-out account's
   data is not used to train its models. This says nothing about retention.
6. Recognized words travel back to the browser. The reducer holds partial and
   final turns in memory (`src/speech/stream.ts:539-541`,
   `src/speech/turns.ts:111-123,158-162`). This path does not send the returned
   transcript back as a second upload.

See [AssemblyAI documentation](https://www.assemblyai.com/docs).

## Model street check (off unless `SW_GATEWAY=1`)

1. The browser calls `gateway.check` only for a voice telling whose words leave
   approaches on more than one street. It sends everything said in that voice
   session (every turn since the person tapped Tell what happened), the corner and
   the device key hash, which the action uses only for its per-device limit. Typed
   and tapped tellings never go (`src/components/LoopPanel.tsx`, `suggest`).
2. With `SW_GATEWAY` unset, `gateway.check` returns before any request
   (`convex/gateway.ts`). Production has had it set to 1 since 2026-12-16; removing
   it turns the check off on the next call, and /proof and /about read the same
   switch (`gateway.status`).
3. When it is on, the action sends AssemblyAI's LLM Gateway the corner's street
   names and ids, and at most 600 characters of those words. It sends no
   audio, no device hash and no timestamp; the words themselves can still say a time
   (`convex/parse/gatewayCheck.ts`, `gatewayRequest`).
4. The model is `gemini-2.5-flash-lite`. AssemblyAI says the Gateway "doesn't store
   the content of prompts or completions for any request. It keeps only usage
   metadata (the model, token counts, status and request ID)", that "Google Gemini
   models have ZDR (zero data retention)", and that it "has opted out of data
   training with all LLM Gateway providers"
   ([Data retention and model training](https://www.assemblyai.com/docs/data-retention-and-model-training),
   read 2026-12-20). The account's Data Controls page also sets a time to delete
   audio and transcripts "in our asynchronous production environment" and LLM Gateway
   inputs and outputs, which does not match the docs page. On 2026-12-20 we changed it
   from 30 days to 1 day; it applies to new requests only, so earlier ones keep 30 days.
   We report both and cannot check either from outside. /privacy states the longer time.
5. The answer is kept only if every word it quotes is in those words. Otherwise, or
   on a timeout after 2 seconds, an error or a spent limit, the grammar's arrow
   stands. The action logs only an HTTP status or an error name.
6. A kept answer only marks the approaches on that street in the leg picker. The
   person still taps one, and the save carries their pick.

## Text it instead (off unless `SW_PHOTON=1`)

1. The corner page asks for a phone number or iMessage email. The browser sends it,
   with the device key hash, to `photonSeats.optIn`, which normalizes it, turns it
   into an HMAC with a server secret (`SW_PHOTON_HMAC_KEY`), and sends the number to
   Photon to create a shared-line assignment. The seat row keeps the HMAC and the
   assignment id. On success the browser gets back only the line to text, the same answer
   for a new or an existing seat, so it shows no one whether a number has texted. A refusal
   can say more: only a number with no seat is told the seats are full, and one that just sent
   STOP is told to try later. No ask
   from the site changes an existing seat or its thread; a thread keeps the room of
   its first text. If Photon's answer to the create
   is lost, the seat stays "creating", and the next ask renews it and resends the same
   idempotency key. Each new seat takes one of the room's daily slots, given back if
   Photon refuses the create; an ask for a seat the number already holds takes none
   (`convex/photonSeats.ts`).
2. Photon delivers each text to `POST /api/photon/webhook`. The route checks the
   Standard Webhooks signature before it reads any field, skips our own line's
   messages, read receipts, reactions and any message without the receiving line, and
   removes the names, plates, phone numbers, emails and web addresses it can spot from
   the words, keeping every corner's street names. It stores the message id, the
   space id and the scrubbed words, and hands the component a copy with every handle
   and word left out (`convex/photonWebhook.ts`, `sanitizeMessage` in
   `convex/photonText.ts`).
3. Each turn reads the scrubbed words with the site's grammar, picks the corner from
   the streets heard (or asks), and texts back what it read and "Reply YES". The
   reply states the movement and street, never the person's words. Only a turn whose words
   are YES and nothing else once names and numbers are removed counts (YES sent twice
   counts once); STOP anywhere in the turn wins, typed with a voice note too, and words
   beside a YES are read again. Each message records the revision it raised, and a
   turn that a newer message overtook before it took the draft writes nothing; a message
   that arrives after YES took the draft does not undo that save. The line saying the story
   saved is kept on the thread until Photon has sent it: if a newer message cancels it, the
   next turn that is not STOP sends it, for up to 15 minutes and within the thread's reply
   limit. STOP deletes it, and a save whose messages came before a STOP keeps no line. It can
   rarely arrive twice, if Photon's answer to a send is lost. A draft's day runs from when its
   first words arrived (`convex/photonTurn.ts`, `convex/photonData.ts`).
4. YES opens a room keyed by an HMAC of the space id and saves through
   `accounts.addFromThread`, the internal twin of `accounts.add`, with engine `thread` and no words: the account keeps the movement and approach,
   and the held copy is deleted. It shows on the corner once the clerk checks it.
   A YES sent twice waits up to 20 seconds for the first one's save, then answers for it:
   its "Saved" line, or a save of its own when the first was refused (the draft goes back
   unless a correction replaced it). Photon cancels the first YES's turn, so its reply
   would not go out. When a held story's 23 hours run out unsaved (the sweep, a YES that
   finds it expired, or a save refused past that point), the thread keeps only the time it
   ran out, no words, and the next YES is told to text the story again. Like a "Saved" line,
   that line is sent again if Photon does not send it, and the record ends once Photon has
   sent it, once Photon has refused it 3 times, when a new story starts, or on STOP. That line, "Still
   saving" and "Nothing is waiting" after a wait go out even when the hour's replies are
   spent; a refusal that put the draft back does not.
   Each "Saved" line gives the story a four-digit number, worked out from its account id.
   TAKE BACK with that number (or UNDO with it), when it is all a turn says, takes back
   that story the way the site's "Take it back" does: it stops counting and leaves the
   corner, and a "Saved" line still owed for it is dropped. Only the thread's own stories
   can match. A number two of them share takes neither, and TAKE BACK with no number only
   says how. The revision check and the removal are one transaction.
   STOP deletes the held words and marks the seat "releasing" at once, and we schedule the
   line's release at Photon about 20 seconds later; a release that fails is retried every sweep. After STOP nothing is read until the person, holding
   a seat again, texts START; any other text gets one line saying how to restart. A cron every 10 minutes deletes held words and
   drafts 23 hours after the first of them arrived, releases seats no one texted
   from after 30 minutes and every seat after 30 days, and adopts or releases any
   Photon assignment no seat accounts for (`convex/photonSeats.ts`, `sweep`).
   Photon sends nothing to a number until that person texts the line, so a seat asked
   for with someone else's number messages no one.
5. Photon keeps its own copy of the chat under its own terms. The component stores
   the project API key in its config table, and its outbox holds the reply texts and,
   for a failed send, Photon's error text.
6. A voice note is held back from its turn and heard first (`convex/photonVoice.ts`).
   Nothing is sent to AssemblyAI until Photon reports the consent line now in use as
   sent, which names it, and only a note sent after that is heard, by the send time
   Photon reports (or the time it reached us, if Photon gives none); a note sent earlier
   is answered with a line asking to send it again. A thread sent an older line, or with
   no report that its line was sent, is sent this one first, and YES saves nothing until
   Photon reports it sent. A spoken YES heard after a newer
   message confirms nothing. STOP, or texting switched off, part way through hearing
   stops the note at its next step. A step already under way can still finish, a
   transcription included; its words are then thrown away, and nothing is kept, queued or
   answered. Typed STOP beside a note stops the thread at once, and the note is not
   downloaded. Otherwise the note takes a per-thread and a daily slot and its worst
   case against the same daily cap as streaming voice (`SW_DAILY_USD_CAP`), all in one
   transaction; past any of them, or while `SW_PAUSE=1`, it is answered as busy. The
   audio is downloaded from Photon into memory, refused unless it is audio of at
   most 10 MiB, uploaded to AssemblyAI's pre-recorded API with the corners' street names as
   keyterms, and transcribed only up to two minutes (`audio_end_at`, on every note
   whatever length it reports), which is all AssemblyAI bills. The transcript is checked every 2 seconds in scheduled steps.
   Its words are scrubbed like a text, and Sorry Wave then asks AssemblyAI to delete
   the transcript, which deletes the uploaded audio with it. The note then joins its
   thread as the newest message. A transcript whose delete has not gone through is kept as an id
   in `photonVoiceJobs`, and the voice sweep asks again after 10 minutes; SECURITY.md lists
   the cases where nothing is left to delete it with; a note whose
   hearing stopped part way is answered as failed. STOP marks every note still
   being heard as stopped, so none of their words are kept, even after START. No row holds audio.

## Convex rows

- The browser connects through the provider in `src/main.tsx:33-51`, with convex-helpers'
  query cache inside it, so a corner's pile stays subscribed between pages (`src/corner/usePile.ts`).
  The server hosts the site and registers the rate limiter
  (`convex/convex.config.ts:9-11`).
- For a token request, the limiter uses the supplied hash as a device key and
  updates usage counters (`convex/speech.ts:84-108,127-132`). It receives no audio.
  The public `speech.usage` query reads only the day's two shared counters, sessions
  and worst-case charge, for /proof: no device key, words or times.
- Seed operations write street corners and crash records
  (`convex/seed.ts:254,364,440-457`, `convex/schema.ts:63-124`).
  These are separate from a visitor's report.
- The scrub removes the names it can spot by pattern, not every one. On the web the person
  sees the scrubbed words before saving and can remove words, as long as what is left still
  reads the same movement. A text thread shows the reading, not the words, and saves no
  words.
- A room holds a device key hash and, for a moment, scrubbed live words. On the web it
  gets them only in a judge room while its Big screen tab is open; a public room gets the
  arrow and no words. The phone apps send a telling to their own room for the scrubbed
  preview, read it back with the room's key and clear it at once. From iOS build 4 and
  Android versionCode 2 the apps also send the words to `accounts.reading`, a query that
  stores nothing, and show its sentences, one per approach the words allow. The save carries
  the tapped approach and turn; the server reads the words again and refuses with
  `READING_CHANGED` when its reading differs. Only the owner's device,
  with the room's key, reads a room's words back; a public room's Big screen shows the arrow,
  its progress, the stamp and the match line, and a judge room's Big screen also shows the
  words. Stop, cancel and closing the Big screen ask the server to clear them; if that
  request fails, the server clears them 15 seconds after the last partial. Saving clears them
  too. Without a Big screen the web sends a room no words, but words still leave the browser: speech goes to AssemblyAI, an unclear spoken
  telling goes to the model street check, and Save sends them to be scrubbed. On confirmation,
  `accounts.add` clears the live words and saves the movement, month and consent.
  It keeps scrubbed words only with permission. The scrub takes out the names, plates, phone
  numbers, weekdays, dates, clock times and times of day it recognizes
  (`convex/parse/scrub.ts`), and runs again until a pass removes nothing. Words are free text,
  so a time said some other way can still get through. `wordsRescrub.batch`, run by hand,
  re-scrubs words saved before a rule existed. Private and held stories stay out of the public
  count.
- Nobody's words are public. No public query or HTTP route returns a person's words, whatever
  the consent: a story on a corner shows its arrow, its movement and its month, and
  `accounts.matches` also returns who moved, the other party and how it was told. The owner's
  page or app keeps their words on the receipt after Save. `convex/publicWords.test.ts` lists every string each public
  function can return, read by hand, and every HTTP route. It fails on a new function, a
  missing one, a new string path, or a words field outside the owner's room read and the judge
  room's Big screen.
- The Stories page reads `stories.list`: a corner's published stories from the public room,
  newest first, a page at a time (a new page asks for at most 50; a page already loaded keeps
  its range and grows as stories are published into it). Each comes with the month it was
  told, its approach and its turn, never the words, the other party (the grammar only guesses
  it), a day, a time, a device key or a room. Judge-room, pending, held, private and taken-back stories are never read.

See [Convex documentation](https://docs.convex.dev/).

## Sentry

The browser starts Sentry only when a DSN is set (`src/main.tsx`, `src/sentry.ts`).
Sentry receives ids, timings and error frames. It never receives a person's words or
audio. **Replay is off in production**; only the test build turns it on (below).

Sentry works out a rough location from the connection and stores it with a report: the
country, and sometimes the city. It stores no IP address. Reports from the phone apps also
carry a random install id, the kind of phone, its system version and its language, and
Android's add the time zone, screen and battery. Measured in Sentry on 2026-12-20. The
[privacy page](https://moonlit-salmon-276.convex.site/privacy) says the same to people.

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
- **Cron check-ins.** The clerk sweep cron runs `convex/sentryCron.ts`, which
  sends Sentry's HTTP check-ins for the `clerk-sweep` monitor: `in_progress`
  with the schedule, then `ok` or `error`. Both carry one random check-in id in
  the body, the status and the monitor name, and nothing about a story or a
  person. The id is also in the Convex log. Without `SENTRY_DSN` none are sent.
  The daily records refresh sends the same kind to `corner-records-refresh`, a
  monitor that is disabled in Sentry and records none (`docs/monitors.md`).
- **Replay.** `REPLAY_ENABLED` in `src/sentry.ts` selects the test build only.
  `src/replay.ts` masks text and inputs, blocks media and disables network
  bodies. The transport strips URLs, styles and DOM attributes. It drops
  recording segments without error ids. `e2e/sentry-replay.spec.ts` intercepts
  a fake ingest address and checks for a masked input update and no planted
  phrase. Run this check before enabling Replay in production.

See [Sentry documentation](https://docs.sentry.io/).

## Corner clerk

A public save in either pile starts as pending. The clerk runs in the WorkOS
staging (test) environment as a WorkOS Agent Auth agent (`SW_CLERK_MODE=agent`). Each run
mints its own autonomous agent token from the clerk's blueprint, WorkOS validates that token
and returns the permissions it carries, and the run then asks WorkOS to revoke its session.
In the fallback mode (`SW_CLERK_MODE=workos`) the server checks an organization API key with
WorkOS instead. The clerk needs `story:scrub` for a second
rule-based scrub and `story:publish` to publish. Counts and lists use only
published stories. If WorkOS is unavailable, the story stays pending. The
clerk retries after 5 seconds, 30 seconds, 2 minutes and 10 minutes. After
that, a cron every 10 minutes tries up to 20 stale pending stories again, least retried
first.

WorkOS receives the agent token (or, in the fallback mode, the key) for validation. Audit
events contain the action, time,
clerk and story IDs, location and an event reference. Metadata contains only
the story ID, corner slug, pile and parser version. WorkOS never receives the
story words, audio or device hash. Convex stores the reference, action, story
ID, time and outcome in `clerkEvents`. The /proof feed shows the last five
actions and outcomes, without times. A caller without a credential WorkOS accepts
for this organization writes no event; a refused agent token gets WorkOS's code, such as
`session_revoked`, in a 403. Local end-to-end tests use bypass mode and
label their events `bypass`.

## Mastra scoring run

Once a day a Node action (`convex/mastraEvalRun.ts`) runs our street and movement scorers as a
Mastra workflow. It reads only the speech fixtures bundled with the code (generated speech, not
human) and the stored legs of their corners. It reads no story, text, voice note or visitor
data. The scorers are plain functions with no model call. Mastra's run state goes to the
`mastra_workflow_snapshots` and `mastra_documents` tables through an internal mutation, and the
result goes to `mastraEvalRuns`, whose newest row /proof shows, only after Mastra's store holds
the run as a success. Mastra's usage telemetry switch is set before this code calls any Mastra
function, and Mastra reads it each time it would send. The tests fail if a run calls `fetch`.

## Limits of this review

The documentation links are starting points. This was an offline source review.
Vendor terms page not checked for any service. I did not verify retention,
training, network logs, account settings or the deployed build.

## AR models

"See it on your table" shows on an iPhone or iPad that supports AR Quick Look, and on
any Android phone. An iPhone opens `/api/models/<corner>.usdz` in AR Quick Look; an Android
phone gets a link that hands `/api/models/<corner>-ar.glb` to Google's Scene Viewer app,
which downloads it if the phone can show it. The route
reads the same file from the static site and returns it with a model content type
(`convex/models.ts`). The Chicago and Brooklyn models hold roads, the lidar ground and one marker per crash
record; the two Kennesaw models hold roads and ground only, because the Georgia rows are
outside this repo. No story, account or device data goes into them or into the request.

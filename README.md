# Sorry Wave

**Say what happened at the corner where you nearly got hit, and see it land beside every crash on file there. Your words are never made public.**

[Open the live site](https://moonlit-salmon-276.convex.site) · [Watch the demo film](https://youtu.be/MX6D5hiVt-U) · [Steps for judges](https://moonlit-salmon-276.convex.site/about#judges) · No login, no key

![A 3D render of Halsted St and Roosevelt Rd in Chicago: yellow points rise from a lidar scan of the street, one for each crash record, higher for later dates](docs/images/writeup/hero.webp)

_Halsted St and Roosevelt Rd, Chicago: 384 crash records on file as of 2026-12-16, each raised to the height of its date over a lidar scan._

[![Sorry Wave demo film: the arrow drawn on Halsted St and Roosevelt Rd, Same way as 9 on file](docs/images/writeup/film-thumb.jpg)](https://youtu.be/MX6D5hiVt-U)

_The demo film. I filmed it on the live site, in the judge room._

## The corner by campus

Chastain Rd and Frey Rd sits right next to Kennesaw State. Georgia DOT has 226 crashes on file as of 2026-12-16 within 40 m of it. Georgia DOT crash data through 2025-12-20, downloaded 2026-12-16. Updated by hand.

That count still misses the car that almost hit you on the way to class, because a near miss never becomes a crash report. On paper the corner looks calmer than it feels on foot. I built Sorry Wave so the close calls count too.

## What it does

You tell Sorry Wave what happened, and it puts it on the real corner next to the crashes on file.

1. Say it, type it, or text it.
2. Sorry Wave reads which street you came from and which way the car went, then draws it as an arrow.
3. You check the arrow. On the site and the text line, no story is saved until you confirm it.
4. It lands beside the crashes. In Chicago and New York, Match shows how many of them had a vehicle that went the same way. Georgia's file has no turn data, so there Match counts near-miss reports that went the same way.

Your words stay private. The corner shows the arrow, the turn and the month. Our public data also gives each story's id, how the person was moving, who else was involved and how they told it. [The privacy page](https://moonlit-salmon-276.convex.site/privacy) has the rest.

![The loop: you tell what happened, the arrow is drawn on the real corner, you check your arrow, and it lands beside the crashes on file](docs/images/writeup/loop.webp)

_Tell what happened, see the arrow drawn on the real corner, check it, and it lands beside the crashes on file._

## Try it (no login, no key)

1. Open the [Chicago judge room](https://moonlit-salmon-276.convex.site/c/chi-halsted-roosevelt?judge).
2. Tap Try the sample. It types the sample sentence from [About, for judges](https://moonlit-salmon-276.convex.site/about#judges) and draws it.
3. If it asks which way they were coming, pick the street. Check the arrow and your words, and save.
4. Optional: tap Tell what happened to say it aloud, Big screen to watch it on a second screen, or Text it instead to send it from iMessage (not from an Android phone) while a line is free. After you save, Copy link shares which crashes it matched.
5. Open [Proof](https://moonlit-salmon-276.convex.site/proof) to see where every number comes from.

Saving in the judge room adds 0 to the public count.

On Android, [get the app from its GitHub release](https://github.com/StephenSook/sorry-wave/releases/latest). The page has the file's checksum, so you can check it before you install.

On iPhone, [get the app from the App Store](https://apps.apple.com/app/id6848950221). I sent it to Apple for review, and the App Store page opens once Apple approves it.

![Three real screens from the live site: the Chastain Rd and Frey Rd corner with grouped crash marks, the Chicago judge room drawing two candidate arrows and asking which street, and the top of the Proof page](docs/images/writeup/screens.webp)

_The live site: Chastain Rd and Frey Rd with its crash marks, the judge room asking which street, and the top of Proof._

## The years view

Tap Years and the drawing turns into a 3D stack. Every crash on file rises to its date. You see a corner's whole history at once.

![The Years view at Halsted St and Roosevelt Rd: every crash on file stands at the height of its date over the street](docs/images/writeup/years.webp)

_The Years view at Halsted St and Roosevelt Rd: all 384 crashes on file as of 2026-12-16, each at the height of its date. Higher is later._

## What people said

> "Visualizing all of these crashes in one place is amazing"
>
> Sam Foster, Board Member, A Better Cobb (email to Stephen, 2026-12-18)

Georgia DOT's crash data team told me by email that showing their data in a free app is fine. So Sorry Wave stays free.

## Proof you can check

![4 corners, 1,382 crash records on file as of 2026-12-16; Chastain Rd and Frey Rd has 226 of them as of 2026-12-16, read from docs/facts.json](docs/images/writeup/numbers.webp)

Every number on the site traces back to a file. The [Proof](https://moonlit-salmon-276.convex.site/proof) page shows each corner's crash count and the sha256 of its snapshot. It also shows the scores from the daily tests, and how often the reader gets a real comment right, with its interval.

## Built with

| Partner    | What it does for you                                                                    | Proof                           |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| Convex     | Keeps every corner and story live, and runs the daily jobs                              | [Partners used](#partners-used) |
| AssemblyAI | Turns your voice into words as you speak                                                | [Partners used](#partners-used) |
| Photon     | Lets you text what happened instead of opening the site                                 | [Partners used](#partners-used) |
| WorkOS     | Gives the corner clerk its own agent identity, in the WorkOS staging (test) environment | [Partners used](#partners-used) |
| Mastra     | Scores the street and movement reader every day                                         | [Partners used](#partners-used) |
| Sentry     | Reports errors from the site and the apps so I can fix them                             | [Partners used](#partners-used) |

![Architecture: you reach the site or the Photon text line, Convex runs the app, and it calls AssemblyAI, WorkOS Agent Auth, Mastra and Sentry](docs/images/writeup/architecture.webp)

_Convex runs the app. AssemblyAI hears speech, Photon carries texts, a WorkOS agent clerks, Mastra runs scorers daily, Sentry catches errors._

## Limits

- 4 corners so far.
- It's a prototype. The reader still gets some stories wrong, which is why you check the arrow before it saves.
- WorkOS runs in its staging (test) environment.
- Sorry Wave stays free while it shows Georgia DOT data.

The next time a driver gives you a sorry wave at Chastain and Frey, it doesn't have to be the end of the story.

---

## Reference

Everything below is for developers and for checking the claims above.

Deploy with `npm run deploy` (needs `CONVEX_DEPLOY_KEY` and `SENTRY_AUTH_TOKEN` in the
environment). Smoke test the deployed site with `npm run e2e:live`.
Each deploy's smoke test, and each daily Live run, saves one story in a judge room at
chi-halsted-roosevelt and takes it back, so it leaves one removed judge-room account row there
by design. Those rows are test runs, not users (`e2e-live/typed.spec.ts`, `docs/monitors.md`).

## How to run locally

You need Node.js 22.14 or later (see `.nvmrc`) and npm.

1. Install the dependencies:

   ```sh
   npm install
   ```

2. Start a local Convex backend. It needs no Convex account and creates nothing in the cloud
   (Convex calls this anonymous local mode; it is in beta). It writes `.env.local` and keeps
   running:

   ```sh
   npm run dev:backend
   ```

3. In a second terminal, load the four corners and their crash records into that local
   backend. It checks every records file against its manifest's sha256, and every row against
   the rules the backend applies, before it sends anything. It refuses to run against anything
   but a local deployment, and can run again without changing anything. A corner moves to a
   new snapshot only once all of its rows are in, so a run that stops halfway leaves the corner
   as it was, and the next run finishes it. Without the private Georgia files it says so,
   creates a Georgia corner with no records only if it does not exist yet, and leaves an
   existing one and its records as they are (`npm run seed -- --dry-run` checks the files and
   sends nothing):

   ```sh
   npm run seed
   ```

4. Start the web app at http://127.0.0.1:5173:

   ```sh
   npm run dev
   ```

5. Open the Chicago judge room at http://127.0.0.1:5173/c/chi-halsted-roosevelt?judge. Georgia's
   crash rows are not in this repository, so on a fresh clone its two corners show the streets
   only, and Tell yours on the home page opens the Chicago corner.

Voice and the corner clerk stay off until the local backend has their server settings, set
with `npx convex env set NAME value`. Voice needs `ASSEMBLYAI_API_KEY` and
`SW_DAILY_USD_CAP`. The clerk needs `SW_CLERK_MODE=agent` (or `workos`, the organization API key fallback) and the
WorkOS settings listed in `.env.example`; until then a story shared to the corner stays pending. Typing and drawing work
without them.

Sentry stays off in local development. Production builds read the public DSN from
`.env.production`.

## How to test

```sh
npm run lint          # ESLint
npm run format:check  # Prettier
npm run typecheck     # TypeScript, web app and convex/
npm test              # Vitest: convex-test for Convex functions, Testing Library for React
npm run build         # Production build into dist/
npm run e2e:install   # Once: download the Playwright Chromium browser
npm run e2e           # Playwright smoke test against the local Convex backend
```

`npm run e2e` reuses a backend and dev server that are already running. If none are running,
Playwright starts both itself.

CI runs all of the above on every push, plus a gitleaks secret scan, a check that no commit
carries an AI co-author line, and five guards that each prove they can fail before they run:

```sh
npm run check:public   # nothing private, no real env file, no credential-shaped string
npm run check:text     # no em or en dashes in user-facing text and docs
npm run check:claims   # claimed partners (a build tool: its settings file), vendors the pages
                       # name and env names must be found in shipped code by its import and
                       # host rules
npm run check:banned   # call paths this project has ruled out
npm run check:bundle   # after a build: core JS at most 185 KB gzip, no 3D code in it,
                       # both fonts present, whole woff2 files and at most 63,964 bytes
```

A merge to main deploys itself (`.github/workflows/deploy.yml`), unless nothing it changed since
the live release reaches the site: docs, tests and tooling skip the deploy, and
`scripts/deploy-paths.sh` keeps that list. After a deploy that failed or was stopped, the next
merge deploys whatever it changed. Each deploy's smoke run loads each kind of page once and
fetches every corner's road file.
A separate workflow (`.github/workflows/live.yml`) runs the whole smoke suite against the
deployed site every day and on demand, with the timed checks and the repeat page loads.

## Architecture

What exists today:

- `src/`: React 19 app (Vite, TypeScript, Tailwind CSS v4). The home page subscribes to the
  `health.status` Convex query.
- `src/routes/`: a small router on the History API, with no added dependency. It serves the home
  page, a page for each corner with a room view and a stories view, a proof page, an about page
  and a 404. A corner page draws that corner (below). The stories page lists the corner's
  published stories from the public room, a page at a time, with the month and the arrow but
  never the words (`convex/stories.ts`).
- `src/machine/`: the optional WebGL2 view. Drag the date or use the month slider. Open Records
  for a table of dates and movements. The view listens for `bb:arrow-land` on `window` with
  `detail: { slug, movementKey, id }` when a story lands, and for `bb:arrow-taken-back` with
  `detail: { slug, id }` when that story is taken back, which ends its selection.
- `src/styles/`: the design tokens (`tokens.css`, with the measured contrast of every text
  color), and the two typefaces, Saira and Nunito Sans. The fonts are self-hosted from
  exact-pinned Fontsource packages: weight axis only, latin subset only.
- `src/components/`: the header, with a sound switch (off until the reader turns it on; then
  short cues play when a story lands, a match shows or something fails) and a motion switch
  (starts from the system's reduced-motion setting). Also the corner drawing: the corner's
  streets from its road file in `data/corners/`, and the crash records in the snapshot from
  `corners.pile` as marks on a 2D canvas, where nearby crashes share a mark that shows how many, plus the count line
  and the data credits.
- `convex/`: the schema and the backend functions. `health.ts` holds the `health.status` query,
  plus an internal mutation and an internal action that record a health check. `kernel.ts`
  holds the `kernel.selfTest` query. `speech.ts` holds the `speech.mintToken` action and the
  internal mutation that applies its rate limits. `clerk.ts` and `clerkData.ts` are the corner
  clerk, and `crons.ts` schedules its sweep. `http.ts` serves `GET /health`,
  `/proof`, `/stats` and `/corners/...`, and the clerk's `POST /clerk/scrub`, `/publish` and
  `/takedown`.
- `convex/corners.ts`: public queries `corners.list`, `corners.pile` (a corner and its crash
  records, which change only with a seed or the daily refresh) and `corners.live` (the counts that move).
  `convex/seed.ts`: the internal mutations `npm run seed` calls. `convex/tallies.ts`: each
  corner's stored record counts, written by the seed's last step, which `corners.live` and
  `proof.summary` read instead of every crash record.
- `convex/convex.config.ts` registers `@convex-dev/static-hosting`. When deployed, the built site
  is served from `/` on the deployment's `.convex.site` host and the app's own HTTP routes move
  under `/api` (so the health route is `/api/health`). It also installs the rate limiter, the
  Photon component, `@convex-dev/geospatial` (the nearest corner to a point picked on the home
  page's map, `convex/geo.ts`) and `@convex-dev/presence` (how many have a corner open,
  `convex/presence.ts`). The map is a drawing of the states; the app never asks for your location.
- Sentry: `@sentry/react` starts only when a DSN is set (production builds). `scripts/deploy.sh`
  sets the release to the commit SHA and uploads hidden source maps with `sentry-cli`, then
  deletes them so they are never served. A Sentry uptime monitor checks `/api/health`.
- Coding sessions are recorded with Entire (`.entire/settings.json`). Checkpoints go to a
  separate private repository, not this one.

## Partners used

| Partner    | Call                                                                                             | Where                              | What it does for you                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Convex     | `useQuery(api.corners.live, { slug: corner })`                                                   | `src/components/CornerLoop.tsx:45` | Every open screen's count moves when the clerk publishes a public story                                                                                                                     |
| Convex     | `app.use(staticHosting, { httpPrefix: "/" })`                                                    | `convex/convex.config.ts:14`       | Serves this site                                                                                                                                                                            |
| Convex     | `app.use(rateLimiter)`                                                                           | `convex/convex.config.ts:15`       | Caps each action that costs money or can be flooded, each on its own window, from a minute to a day. Paid speech, texted voice notes and the street check also stop at the daily dollar cap |
| Convex     | `app.use(geospatial)`                                                                            | `convex/convex.config.ts:19`       | Keeps every corner's centre in a geospatial index                                                                                                                                           |
| Convex     | `const hits = await cornerIndex.nearest(ctx, {`                                                  | `convex/geo.ts:66`                 | Finds the nearest corner to a point you pick on the map, or says plainly that none is close                                                                                                 |
| Convex     | `app.use(presence)`                                                                              | `convex/convex.config.ts:21`       | Tracks which tabs have a corner open                                                                                                                                                        |
| Convex     | `await presence.heartbeat(ctx, presenceRoom(slug), sessionId, sessionId, PRESENCE_INTERVAL_MS);` | `convex/presence.ts:34`            | Your open corner page says it is still there                                                                                                                                                |
| Convex     | `const online = await presence.listRoom(ctx, presenceRoom(slug), true, HERE_NOW_LIMIT + 1);`     | `convex/presence.ts:64`            | Shows how many have that corner open right now: a count, never who                                                                                                                          |
| AssemblyAI | `new sdk.StreamingTranscriber(params)`                                                           | `src/speech/stream.ts:153`         | Turns what you say into words as you speak                                                                                                                                                  |
| AssemblyAI | `fetch(TOKEN_URL, {`                                                                             | `convex/speech.ts:172`             | Mints a short-lived token, so the browser never holds the API key                                                                                                                           |
| AssemblyAI | `call(apiKey, "POST", "/v2/upload", audio, "application/octet-stream")`                          | `convex/photonVoice.ts:96`         | Hears a voice note you text to the line, up to two minutes                                                                                                                                  |
| AssemblyAI | `await call(apiKey, "DELETE"`                                                                    | `convex/photonVoice.ts:119`        | Asks AssemblyAI to delete that transcript, and the audio with it, once it is read; the sweep retries a failed delete                                                                        |
| WorkOS     | `clerk.workos.agents.mintToken({`                                                                | `convex/clerk.ts:102`              | Gives the corner clerk, a WorkOS Agent Auth agent, its own short-lived token for each run, in the WorkOS staging (test) environment                                                         |
| WorkOS     | `.post<AgentValidation>(`                                                                        | `convex/clerk.ts:84`               | WorkOS checks that agent token, and the permission it carries, before the clerk scrubs, publishes or takes down a story                                                                     |
| WorkOS     | `clerk.workos.agents.revokeInstanceSession(session)`                                             | `convex/clerk.ts:116`              | Asks WorkOS to revoke the run's agent session when the run ends                                                                                                                             |
| WorkOS     | `workos.apiKeys.createValidation({ value })`                                                     | `convex/clerk.ts:56`               | In the fallback mode, the clerk checks an organization API key and its permission instead                                                                                                   |
| WorkOS     | `clerk.workos.auditLogs.createEvent(`                                                            | `convex/clerk.ts:137`              | Records each clerk step as an audit event                                                                                                                                                   |
| Sentry     | `Sentry.init({`                                                                                  | `src/sentry.ts:25`                 | Reports errors from visitors' browsers                                                                                                                                                      |
| Sentry     | `npx sentry-cli sourcemaps upload`                                                               | `scripts/sentry-sourcemaps.sh:37`  | Maps those errors to source lines                                                                                                                                                           |
| Sentry     | `sendCheckIn(url, checkInId, "in_progress", config)`                                             | `convex/sentryCron.ts:100`         | Flags it in Sentry if the clerk sweep misses a run or fails                                                                                                                                 |
| Photon     | `app.use(photon)`                                                                                | `convex/convex.config.ts:17`       | Installs Photon's Convex component, which holds the queue of your texts                                                                                                                     |
| Photon     | `verifyWebhook(body, Object.fromEntries(request.headers), { secret })`                           | `convex/photonWebhook.ts:50`       | Checks each text really came from Photon before any of it is read                                                                                                                           |
| Photon     | `const seat = await assignments.create({`                                                        | `convex/photonSeats.ts:124`        | Gives you an iMessage line to text what happened to                                                                                                                                         |
| Photon     | `await ctx.runMutation(components.photon.inbound.enqueue, {`                                     | `convex/photonData.ts:137`         | Queues your texts as one turn, so a burst gets one answer                                                                                                                                   |
| Photon     | `const sent = await photon.sendMessage(ctx, {`                                                   | `convex/photonTurn.ts:305`         | Texts back what it read and, after YES, the corner link                                                                                                                                     |
| Photon     | `photon.client.projects.downloadAttachment({ path })`                                            | `convex/photonVoice.ts:162`        | Fetches a voice note you texted into memory, never into storage                                                                                                                             |
| Mastra     | `const workflow = createWorkflow({`                                                              | `convex/mastraEvalRun.ts:144`      | Runs our street and movement scorers once a day as one workflow: read every speech fixture, then score it; /proof shows a run only once Mastra has saved it as a success                    |
| Mastra     | `const result = await SCORERS[name].run({`                                                       | `convex/mastraEvalRun.ts:99`       | Three scorers with no model call check the legs, the turn and the named streets against answers written by hand                                                                             |
| Mastra     | `const storage = new ConvexStore({ id: "convex-in-process", client: inProcessClient(ctx) });`    | `convex/mastraEvalRun.ts:152`      | Keeps each run's state in this app's Convex database, through an internal mutation                                                                                                          |

Our street and movement scorers run as a Mastra workflow over 228 speech fixtures (generated
speech, not human), once a day on the live deployment. /proof shows the newest run's Mastra run id
and each scorer's count. The live texting turn does not use Mastra.

Also used while building: Entire (session checkpoints), sent to a separate private repository.
Revyl ran the native iOS and Android builds on its cloud devices for the checks in `ios/NOTES.md`
and `android/NOTES.md`; it ships no product code.

`scripts/check-claims.mjs` fails CI in both directions, as far as its rules can see: it finds a
partner in the shipped code by an import or a call to the partner's host. A partner listed in
`hackathon.md` must be found that way (a build tool needs its enabled settings file instead); a
partner found that way must be listed there and have a row above, and each row's call must be on
the line it cites. It also fails when this README, `hackathon.md`, `docs/`, `index.html`, the
app's own copy, the `package.json` description or the repository's GitHub About text names a
vendor it finds in no shipped code, unless a written exception says why the mention is not a
product claim.

Considered and not used:

- Supermemory: stories are structured rows that Convex already holds, and matching is by leg and
  movement, not by meaning.
- Daytona: the app runs no untrusted code.
- Treg: every data source is free and needs no key.
- Instabox: no job in the product.
- Hedra: nothing in the product is generated media.
- Convex vector search: Vector search is not used. The nearest corner is found by place (the
  Geospatial component) and stories match by leg and movement, so nothing needs embeddings or a
  paid model.

**Credits**: [three.js](https://threejs.org/) (MIT), including the [clipping example](https://threejs.org/examples/#webgl_clipping) for the moving plane idea. The space-time cube follows Torsten Hagerstrand's time geography in GIS.

## License

MIT. See `LICENSE`.

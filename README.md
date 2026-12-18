# Sorry Wave

A student who nearly got hit crossing to class says what happened out loud. The story lands on
the real corner, beside the crash records within 40 m of it and the count of other people's
reports there.

Status: working build. At a seeded corner you can type or say what happened, draw the arrow
and save it; the story lands beside the crashes on record. Each corner's Stories tab lists the
stories people chose to show there, newest first, with the month and the arrow in words.

## Live app

https://moonlit-salmon-276.convex.site (health check: `/api/health`; the commit it serves:
`/status.json`)

![The 3D time view at Halsted St and Roosevelt Rd in Chicago: each crash in the snapshot rises above a lidar scan of the street to the height of its date, with an arrow for the first vehicle in its record that we could place on a street going straight, turning or making a U-turn](docs/images/live-timeview-chi-halsted-roosevelt.webp)

_Halsted St and Roosevelt Rd, Chicago: the crashes within 40 m in our snapshot, stacked by date over a lidar scan of the street. An arrow shows the first vehicle in a record that we could place on a street going straight, turning or making a U-turn; a dot means no vehicle in that record could be placed that way._

| The corner                                                                                                                                                                                                                                                                                             | The proof                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![The corner page for Chastain Rd and Frey Rd near Kennesaw State: a road map where each mark groups nearby crashes Georgia DOT has on file and shows how many, a yellow Tell what happened button, and a count of the tabs that have this corner open](docs/images/live-corner-ga-chastain-frey.webp) | ![The Proof page: how often the parser draws a real comment right, with its interval and a hash of the labelled set, and each corner's crash count and snapshot hash](docs/images/live-proof.webp) |

Real captures of the deployed site.

## Quick tour

No login. Saving in the judge room adds 0 to the public count. A text thread stays in the room
of its first text.

Nobody's words are ever public. A corner shows only where people went and the month.

| Open                                                                                       | What you see                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [About, for judges](https://moonlit-salmon-276.convex.site/about#judges)                   | Numbered steps, with a sample sentence to paste                                                                                                          |
| [Chicago judge room](https://moonlit-salmon-276.convex.site/c/chi-halsted-roosevelt?judge) | Type it, Draw it, pick the street, Save: the arrow lands and Match shows how many crashes on file went the same way                                      |
| Tell what happened                                                                         | The same by voice; your words appear as you speak (uses your microphone)                                                                                 |
| Big screen                                                                                 | Opens this room in a second tab; its arrow and count update live (a judge room's shows the words too)                                                    |
| See the years                                                                              | The 3D view of the crashes in the snapshot, by date                                                                                                      |
| [Proof](https://moonlit-salmon-276.convex.site/proof)                                      | Crash counts and sha256 per corner, kernel parity, the movement score on real comments, the corner clerk's two refusals on demand, and the read-only API |

Deploy with `npm run deploy` (needs `CONVEX_DEPLOY_KEY` and `SENTRY_AUTH_TOKEN` in the
environment). Smoke test the deployed site with `npm run e2e:live`.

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

A separate workflow (`.github/workflows/live.yml`) runs the smoke suite against the deployed site
every day and on demand.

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
  records, which change only when the seed runs) and `corners.live` (the counts that move).
  `convex/seed.ts`: the internal mutations `npm run seed` calls.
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
| Convex     | `useQuery(api.corners.live, { slug: corner })`                                                   | `src/components/CornerLoop.tsx:18` | Every open screen's count moves when the clerk publishes a public story                                                                                                                     |
| Convex     | `app.use(staticHosting, { httpPrefix: "/" })`                                                    | `convex/convex.config.ts:17`       | Serves this site                                                                                                                                                                            |
| Convex     | `app.use(rateLimiter)`                                                                           | `convex/convex.config.ts:18`       | Caps each action that costs money or can be flooded, each on its own window, from a minute to a day. Paid speech, texted voice notes and the street check also stop at the daily dollar cap |
| Convex     | `app.use(geospatial)`                                                                            | `convex/convex.config.ts:22`       | Keeps every corner's centre in a geospatial index                                                                                                                                           |
| Convex     | `const hits = await cornerIndex.nearest(ctx, {`                                                  | `convex/geo.ts:66`                 | Finds the nearest corner to a point you pick on the map, or says plainly that none is close                                                                                                 |
| Convex     | `app.use(presence)`                                                                              | `convex/convex.config.ts:24`       | Tracks which tabs have a corner open                                                                                                                                                        |
| Convex     | `await presence.heartbeat(ctx, presenceRoom(slug), sessionId, sessionId, PRESENCE_INTERVAL_MS);` | `convex/presence.ts:34`            | Your open corner page says it is still there                                                                                                                                                |
| Convex     | `const online = await presence.listRoom(ctx, presenceRoom(slug), true, HERE_NOW_LIMIT + 1);`     | `convex/presence.ts:64`            | Shows how many have that corner open right now: a count, never who                                                                                                                          |
| Firecrawl  | `app.use(firecrawl, { env: { FIRECRAWL_API_KEY: app.env.FIRECRAWL_API_KEY } })`                  | `convex/convex.config.ts:26`       | Installs Firecrawl's Convex component, which holds the API key on the server                                                                                                                |
| Firecrawl  | `results = await firecrawl.search(ctx, search.query, {`                                          | `convex/cornerWork.ts:378`         | Once a week, searches official transport agency sites for each corner                                                                                                                       |
| Firecrawl  | `page = await firecrawl.scrape(ctx, url, {`                                                      | `convex/cornerWork.ts:413`         | Reads each new official page for "Who is already working on this corner". A row is kept only when the page names both streets and has its title and sentence word for word                  |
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
| Sentry     | `sendCheckIn(url, checkInId, "in_progress")`                                                     | `convex/sentryCron.ts:84`          | Flags it in Sentry if the clerk sweep misses a run or fails                                                                                                                                 |
| Photon     | `app.use(photon)`                                                                                | `convex/convex.config.ts:20`       | Installs Photon's Convex component, which holds the queue of your texts                                                                                                                     |
| Photon     | `verifyWebhook(body, Object.fromEntries(request.headers), { secret })`                           | `convex/photonWebhook.ts:50`       | Checks each text really came from Photon before any of it is read                                                                                                                           |
| Photon     | `const seat = await assignments.create({`                                                        | `convex/photonSeats.ts:124`        | Gives you an iMessage line to text what happened to                                                                                                                                         |
| Photon     | `await ctx.runMutation(components.photon.inbound.enqueue, {`                                     | `convex/photonData.ts:120`         | Queues your texts as one turn, so a burst gets one answer                                                                                                                                   |
| Photon     | `const sent = await photon.sendMessage(ctx, {`                                                   | `convex/photonTurn.ts:178`         | Texts back what it read and, after YES, the corner link                                                                                                                                     |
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

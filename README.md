# Sorry Wave

A student who nearly got hit crossing to class says what happened out loud. The story lands on
the real corner, beside every crash already on record there and every neighbour's story.

Status: early build. Today the app is a page that shows whether the Convex backend answers.

## Live app

Not deployed yet.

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

3. In a second terminal, start the web app at http://127.0.0.1:5173:

   ```sh
   npm run dev
   ```

Sentry stays off until `VITE_SENTRY_DSN` is set (see `.env.example`).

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

CI runs all of the above on every push, plus a gitleaks secret scan and a check that no commit
carries an AI co-author line.

## Architecture

What exists today:

- `src/`: React 19 app (Vite, TypeScript, Tailwind CSS v4). The home page subscribes to the
  `health.status` Convex query.
- `convex/`: schema, one public query, one internal mutation, one internal action, a cron file,
  and a `GET /health` HTTP action.
- `convex/convex.config.ts` registers `@convex-dev/static-hosting`. When deployed, the built site
  is served from `/` on the deployment's `.convex.site` host and the app's own HTTP routes move
  under `/api` (so the health route is `/api/health`).
- Sentry: `@sentry/react` starts only when a DSN is set. `scripts/sentry-sourcemaps.sh` uploads
  source maps with `sentry-cli`, reading `SENTRY_AUTH_TOKEN` from the environment.
- Coding sessions are recorded with Entire (`.entire/settings.json`). Checkpoints go to a
  separate private repository, not this one.

## Partners used

Wired today: Convex, Sentry (off until a DSN is set), Entire (session checkpoints).

## License

MIT. See `LICENSE`.

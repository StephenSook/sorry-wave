# Notes for coding agents

Build and test guidance for anyone, human or agent, working in this repository.

## Stack

- Web app: React 19, Vite, TypeScript, Tailwind CSS v4 (`src/`).
- Backend: Convex (`convex/`). The built site is served by `@convex-dev/static-hosting` from the
  deployment's `.convex.site` host; the app's own HTTP routes live under `/api`.
- Errors and releases: Sentry (`src/sentry.ts`, `scripts/deploy.sh`).
- Node.js 22.14 or later (`.nvmrc`). Dependencies are pinned to exact versions (`.npmrc`).

## Commands

```sh
npm install
npm run dev:backend   # local anonymous Convex backend on 127.0.0.1:3210 and :3211
npm run dev           # web app on 127.0.0.1:5173
npm run lint
npm run format:check  # run `npm run format` to fix
npm run typecheck
npm test              # Vitest
npm run build
npm run e2e           # Playwright against the local backend
npm run e2e:live      # Playwright against the deployed site
bash scripts/check-public.sh   # pre-publish guard
```

Every check CI runs must pass locally before a commit. CI runs lint, format, typecheck, unit
tests, build, end-to-end tests, a gitleaks secret scan, the pre-publish guard, and a commit
message check.

## Conventions

- One logical change per commit, with a subject of 100 characters or fewer.
- No AI co-author lines and no "Generated with" lines in commit messages or pull request text.
  CI fails on them.
- Keys never enter the repository, a browser bundle or a log. Server secrets live in Convex
  environment variables. `.env.production` holds only public `VITE_` values.
- No em dashes or en dashes in user-facing text or docs.
- `hackathon.md` stays at 11,500 characters or fewer, with a few lines per session. The full
  notes of a session go to `docs/BUILD-LOG.md`.
- Every partner, technology and number the README names must be wired in shipped code.
- Write a failing test first, then the code. A test that skips in CI is treated as a failure.
- Sorry Wave stays free on the web, iOS and Android while Georgia crash data shows: no paid
  tier and no in-app purchase. GDOT's crash data team allowed its data in a free app only
  (2026-12-18; see the Georgia section of `data/README.md`).

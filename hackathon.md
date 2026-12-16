# Hackathon log

- **Project:** Sorry Wave
- **Event:** Build Break
- **What it does:** a student says what happened at a corner where they nearly got hit; the story lands on the real corner beside every crash on record and every neighbour story
- **Live app:** https://moonlit-salmon-276.convex.site
- **Repo:** https://github.com/StephenSook/sorry-wave (public)
- **Frontend:** Convex static hosting (@convex-dev/static-hosting), production deployment
- **Convex deployment:** production moonlit-salmon-276, development whimsical-owl-605 (project sorry-wave)
- **Components:** @convex-dev/static-hosting
- **Partner stack:** convex, sentry, entire
- **Convex features:** schema, indexes, queries, mutations, actions, HTTP actions, crons (none scheduled yet), realtime queries, registered component
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-15T19:27:23Z
- **Last updated:** 2026-12-16T04:14:06Z

## Partner evidence

- **Convex:** schema, a public query, an internal mutation and action, a `GET /health` HTTP action served under `/api`, an empty crons file, and the static-hosting component registered but not deployed (`convex/schema.ts`, `convex/health.ts`, `convex/http.ts`, `convex/crons.ts`, `convex/convex.config.ts`, `src/App.tsx`)
- **Sentry:** browser SDK with an error boundary and React 19 error hooks, off by default until `VITE_SENTRY_DSN` is set (`src/sentry.ts`, `src/main.tsx`); source map upload script is build tooling and has not been run (`scripts/sentry-sourcemaps.sh`)

## Log

### 2026-12-16 - setup (M0)
Renamed the starter to Sorry Wave (`package.json`, `index.html`, `src/App.tsx`). Entire session capture enabled with checkpoints sent to a separate private repo (`.entire/settings.json`). Public GitHub repo created with CI (lint, format, typecheck, unit with convex-test, build, e2e, gitleaks, no AI co-author lines). Fixed a CI race: e2e now waits for `/api/health`, which exists only after functions are pushed (`playwright.config.ts`). Deployed backend and site to Convex production; `npm run e2e:live` passes 3 of 3 on the live URL and fails 2 of 3 against a deployment with no site (control). Sentry: project sorry-wave, release = commit SHA, hidden source maps uploaded then removed from `dist/` (`scripts/deploy.sh`), uptime monitor on `/api/health`.

### 2026-12-15 - working tree
Created the blank starter, with no product idea yet. The home page shows live backend status from the `health.status` query (`src/App.tsx`, `convex/health.ts`). Vite, React 19, TypeScript and Tailwind CSS v4 on the front end. Convex runs as an anonymous local backend in development; nothing is deployed. Sentry is wired but off until a DSN is set (`src/sentry.ts`). Tests: Vitest with convex-test and Testing Library, plus one Playwright smoke test against the local backend (`convex/health.test.ts`, `src/App.test.tsx`, `e2e/home.spec.ts`).

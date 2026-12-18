#!/usr/bin/env bash
# Production deploy: push the Convex backend, build the site with the Sentry
# release set to the commit SHA, create and finalize that release, upload source
# maps to Sentry (then delete them from dist/), upload dist/ to Convex static
# hosting, mark the release as deployed to production, and run the live smoke
# suite against the deployed site.
#
# Reads CONVEX_DEPLOY_KEY (production deploy key) and SENTRY_AUTH_TOKEN from the
# environment. Never write either into a file in this repo.
set -euo pipefail

: "${CONVEX_DEPLOY_KEY:?CONVEX_DEPLOY_KEY is not set}"
: "${SENTRY_AUTH_TOKEN:?SENTRY_AUTH_TOKEN is not set}"

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree has uncommitted changes. Commit first so the release matches a commit." >&2
  exit 1
fi

release="$(git rev-parse HEAD)"
export VITE_SENTRY_RELEASE="$release"
export SENTRY_RELEASE="$release"
export SENTRY_ORG="${SENTRY_ORG:-stephen-sookra}"
export SENTRY_PROJECT="${SENTRY_PROJECT:-sorry-wave}"

# Builds with the production VITE_CONVEX_URL, then pushes functions and schema.
npx convex deploy --cmd "npm run build" --cmd-url-env-var-name VITE_CONVEX_URL

# Every corner's centre into the nearest-corner index (convex/geo.ts). Idempotent: after the
# first deploy it writes nothing. Runs before the smoke suite, so the live site's nearest-corner
# query has corners to find from the first page load.
npx convex run geo:indexCorners '{}'

# The release exists and is finalized before its source maps are uploaded.
npx sentry release create "$SENTRY_ORG/$release" --project "$SENTRY_PROJECT" --finalize
bash scripts/sentry-sourcemaps.sh dist

npx @convex-dev/static-hosting deploy --skip-build --skip-convex

# Marks the release as deployed to production, so Sentry ties new issues to it.
npx sentry release deploy "$SENTRY_ORG/$release" production

# A deploy is done only when the deployed site passes the smoke suite. The functional checks
# run first, and they make the first requests to the new deployment. The timed checks (@perf)
# run after them, so a cold first request right after the upload is not the one timed. The
# daily Live workflow runs everything together and times the site as a visitor finds it.
# The weekly paid funding check (@weekly) runs only in that workflow, never per deploy.
# Each run fails on its own if it finds no tests.
export LIVE_URL="${LIVE_URL:-https://moonlit-salmon-276.convex.site}"
npm run e2e:live -- --grep-invert "@perf|@weekly"
npm run e2e:live -- --grep @perf

echo "Deployed release $release; live smoke suite passed."

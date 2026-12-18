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

# Every shown corner's stored counts, and the judge door's kernel points (convex/tallies.ts):
# the pages read these instead of every crash record. seed:finishRecords writes them with each
# seed; this fills in a corner seeded before they existed, or after TALLY_VERSION changes.
# Idempotent: when every tally is current it reads only the stored tallies and writes nothing. A missing tally is never wrong, only slower: the pages count the records instead.
# It prints how many corners it wrote, found current, and found unusable: an unusable corner's
# pages still count every record until the corner is seeded again (seed:backfillCornerTally).
npx convex run seed:backfillTallies '{}'

# The release exists and is finalized before its source maps are uploaded.
npx sentry release create "$SENTRY_ORG/$release" --project "$SENTRY_PROJECT" --finalize
bash scripts/sentry-sourcemaps.sh dist

npx @convex-dev/static-hosting deploy --skip-build --skip-convex

# Marks the release as deployed to production, so Sentry ties new issues to it.
npx sentry release deploy "$SENTRY_ORG/$release" production

# A deploy is done only when the deployed site passes the smoke suite. Per deploy it loads each
# kind of page once and fetches every corner's road file (no page, no backend call), to keep the
# backend's reads small on Convex's free plan: the timed checks (@perf, six loads of one corner)
# and the repeat loads (@daily) run only in the daily Live workflow, which runs everything and
# times the site as a visitor finds it. The weekly paid funding check (@weekly) runs only in that
# workflow too. The run fails if it finds no tests.
export LIVE_URL="${LIVE_URL:-https://moonlit-salmon-276.convex.site}"
# The release just deployed: tests that compare the site with committed files first check the
# site serves it (e2e-live/release.ts). The upload can take a few seconds to reach every edge,
# so the suite starts only once /status.json names it (retries for about a minute), and tests
# this release, never the one before.
export RELEASE_SHA="$release"
SHA="$release" bash scripts/check-live-status.sh
npm run e2e:live -- --grep-invert "@perf|@weekly|@daily"

echo "Deployed release $release; live smoke suite passed."

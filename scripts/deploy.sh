#!/usr/bin/env bash
# Production deploy: push the Convex backend, build the site with the Sentry
# release set to the commit SHA, upload source maps to Sentry (then delete them
# from dist/), and upload dist/ to Convex static hosting.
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

bash scripts/sentry-sourcemaps.sh dist

npx @convex-dev/static-hosting deploy --skip-build --skip-convex

echo "Deployed release $release."

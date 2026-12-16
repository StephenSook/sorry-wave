#!/usr/bin/env bash
# Upload the source maps in dist/ to Sentry, then delete them from dist/ so
# they are not served to visitors. Run after `npm run build` and before any
# upload of dist/ to hosting.
#
# Reads SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT from the environment
# (and SENTRY_RELEASE if set). Never write the token into a file in this repo.
#
# Usage: npm run sentry:sourcemaps [-- path/to/dist]
set -euo pipefail

: "${SENTRY_AUTH_TOKEN:?SENTRY_AUTH_TOKEN is not set}"
: "${SENTRY_ORG:?SENTRY_ORG is not set}"
: "${SENTRY_PROJECT:?SENTRY_PROJECT is not set}"

dist_dir="${1:-dist}"
if [ ! -d "$dist_dir" ]; then
  echo "No $dist_dir directory. Run npm run build first." >&2
  exit 1
fi

map_count=$(find "$dist_dir" -type f -name '*.map' | wc -l | tr -d ' ')
if [ "$map_count" -eq 0 ]; then
  echo "No .map files in $dist_dir. Check build.sourcemap in vite.config.ts." >&2
  exit 1
fi

release_args=()
if [ -n "${SENTRY_RELEASE:-}" ]; then
  release_args=(--release "$SENTRY_RELEASE")
fi

npx sentry-cli sourcemaps inject "$dist_dir"
npx sentry-cli sourcemaps upload \
  --org "$SENTRY_ORG" \
  --project "$SENTRY_PROJECT" \
  ${release_args[@]+"${release_args[@]}"} \
  "$dist_dir"

find "$dist_dir" -type f -name '*.map' -delete
echo "Uploaded $map_count source map file(s) to Sentry and removed them from $dist_dir."

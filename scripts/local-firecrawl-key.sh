#!/usr/bin/env bash
# Gives the local anonymous Convex backend a placeholder FIRECRAWL_API_KEY.
#
# The Firecrawl component declares its key required (convex/convex.config.ts), so no push
# succeeds on a deployment without one. A fresh checkout has no local deployment yet: its first
# push makes the deployment and then stops at the missing key. This script lets that one push
# stop there, sets the placeholder, and fails on any other push error. Nothing local calls
# Firecrawl: the refresh runs only from the weekly cron on production (convex/cornerWork.ts).
#
# Run before `npm run e2e` (CI does) or `npm run dev:backend` in a new checkout.
set -u
export CONVEX_AGENT_MODE=anonymous

if npx convex env get FIRECRAWL_API_KEY >/dev/null 2>&1; then
  echo "local backend already has FIRECRAWL_API_KEY"
  exit 0
fi

# The one error this script expects, word for word as the Convex CLI prints it.
expected="Environment variable FIRECRAWL_API_KEY is declared as required in convex.config.ts but its value was not set."
log=$(mktemp)
if npx convex dev --once >"$log" 2>&1; then
  # The push worked, so the backend already has a key. Never overwrite it.
  echo "local push worked; the backend already has FIRECRAWL_API_KEY"
  exit 0
fi
if ! grep -qF "$expected" "$log"; then
  cat "$log"
  echo "FAIL: the first local push failed for a reason other than the missing Firecrawl key." >&2
  exit 1
fi
echo "first local push stopped at the missing key, as expected"
npx convex env set FIRECRAWL_API_KEY fc-local-placeholder

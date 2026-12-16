#!/usr/bin/env bash
# Fails unless the live site's /status.json names commit $SHA. A new upload can
# take a few seconds to reach every edge, so it asks up to $ATTEMPTS times
# (default 12), $WAIT seconds apart (default 5): about a minute at most.
# Run by .github/workflows/deploy.yml after each deploy, with SHA set to the
# commit that CI run tested.
# Usage: SHA=<40-character commit> LIVE_URL=https://... bash scripts/check-live-status.sh
set -euo pipefail

: "${SHA:?SHA is not set (the commit the live site must serve)}"
: "${LIVE_URL:?LIVE_URL is not set (the deployed site, e.g. https://moonlit-salmon-276.convex.site)}"
if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "SHA is \"$SHA\", not a full 40-character commit SHA." >&2
  exit 1
fi
attempts="${ATTEMPTS:-12}"
wait="${WAIT:-5}"
if ! [[ "$attempts" =~ ^[1-9][0-9]*$ && "$wait" =~ ^[0-9]+$ ]]; then
  echo "ATTEMPTS must be a whole number from 1 and WAIT a whole number of seconds." >&2
  exit 1
fi

# Prints the sha field of the JSON on stdin, or "unreadable".
read_sha='let s = "";
process.stdin.on("data", (d) => (s += d)).on("end", () => {
  try {
    process.stdout.write(String(JSON.parse(s).sha));
  } catch {
    process.stdout.write("unreadable");
  }
});'

for attempt in $(seq 1 "$attempts"); do
  # The query string only defeats a cache in front of the site; the file is the same.
  if json="$(curl -fsS --max-time 10 "$LIVE_URL/status.json?attempt=$attempt")"; then
    served="$(printf '%s' "$json" | node -e "$read_sha")"
    if [ "$served" = "$SHA" ]; then
      echo "Live site $LIVE_URL serves commit $SHA (status.json, attempt $attempt of $attempts)."
      if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
        echo "Live status.json names commit $SHA." >> "$GITHUB_STEP_SUMMARY"
      fi
      exit 0
    fi
    echo "Attempt $attempt of $attempts: status.json names $served, not $SHA."
  else
    echo "Attempt $attempt of $attempts: could not fetch $LIVE_URL/status.json."
  fi
  if [ "$attempt" -lt "$attempts" ]; then sleep "$wait"; fi
done
echo "FAIL: after $attempts attempts, $LIVE_URL/status.json does not name commit $SHA." >&2
exit 1

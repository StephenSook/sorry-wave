#!/usr/bin/env bash
# Fails when shipped code uses a call path this project has ruled out:
#   - the AssemblyAI SDK's createTemporaryToken, which calls the older
#     GET /v3/token path with no access scoping; tokens are minted by our own
#     rate-limited Convex action with POST /v1/token
#   - the format_turns streaming option (formatTurns in the SDK), which is not in the
#     current streaming spec; finals arrive formatted without it
#   - ultralytics (licence)
#   - the device's location (navigator.geolocation) and any place lookup (a geocoder): the
#     home page's nearest corner comes only from a point picked on its drawn map
# Usage: bash scripts/check-banned.sh [--selftest]
set -euo pipefail

banned_re='createTemporaryToken|/v3/token|format_turns|formatTurns|ultralytics|geolocation|geocod'

scan() {
  local root="$1" files=() browser=() f
  while IFS= read -r -d '' f; do
    [ -f "$root/$f" ] || continue
    files+=("$root/$f")
    if [[ "$f" == src/* ]]; then browser+=("$root/$f"); fi
  done < <(git -C "$root" ls-files -z --cached --others --exclude-standard -- \
    'src' 'convex' 'kernel' 'package.json' ':(exclude)scripts/check-banned.sh')
  if [ "${#files[@]}" -eq 0 ]; then
    echo "FAIL: no files to scan." >&2
    return 1
  fi
  if [ "${#browser[@]}" -eq 0 ]; then
    echo "FAIL: no source files under src/." >&2
    return 1
  fi
  echo "check-banned: scanning ${#browser[@]} files under src/ for the server WorkOS SDK."
  if grep -l -I -F -e '@workos-inc/node' -- "${browser[@]}" >&2; then
    echo "check-banned: WorkOS SDK in browser source." >&2
    return 1
  else
    [ "$?" -eq 1 ] || return 1
  fi
  # Without case, so GEOCODER_URL and Geolocation count too.
  if grep -n -I -i -E -e "$banned_re" -- "${files[@]}" >&2; then
    echo "check-banned: banned call path above." >&2
    return 1
  fi
  echo "check-banned: clean, ${#files[@]} files scanned."
}

selftest() {
  local tmp ok=0
  tmp="$(mktemp -d)"
  git -C "$tmp" init -q
  echo '{}' > "$tmp/package.json"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest FAILED: package alone passed" >&2; ok=1; else echo "selftest ok: package alone fails"; fi
  mkdir -p "$tmp/src"
  echo 'export const a = 1;' > "$tmp/src/a.ts"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest ok: clean passes"; else echo "selftest FAILED: clean" >&2; ok=1; fi
  echo 'import { WorkOS } from "@workos-inc/node";' > "$tmp/src/sdk.ts"
  if scan "$tmp"; then echo "selftest FAILED: browser WorkOS import passed" >&2; ok=1; else echo "selftest ok: browser WorkOS import fails"; fi
  rm "$tmp/src/sdk.ts"
  echo 'client.streaming.createTemporaryToken({});' > "$tmp/src/b.ts"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest FAILED: banned call passed" >&2; ok=1; else echo "selftest ok: banned call fails"; fi
  rm "$tmp/src/b.ts"
  echo 'new StreamingTranscriber({ formatTurns: true });' > "$tmp/src/c.ts"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest FAILED: formatTurns passed" >&2; ok=1; else echo "selftest ok: formatTurns fails"; fi
  rm "$tmp/src/c.ts"
  echo 'navigator.geolocation.getCurrentPosition(done);' > "$tmp/src/d.ts"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest FAILED: device location passed" >&2; ok=1; else echo "selftest ok: device location fails"; fi
  rm "$tmp/src/d.ts"
  echo 'await fetch(GEOCODER_URL + place);' > "$tmp/src/e.ts"
  if scan "$tmp" > /dev/null 2>&1; then echo "selftest FAILED: place lookup passed" >&2; ok=1; else echo "selftest ok: place lookup fails"; fi
  rm -rf "$tmp"
  return "$ok"
}

if [ "${1:-}" = "--selftest" ]; then selftest; else scan "$(git rev-parse --show-toplevel)"; fi

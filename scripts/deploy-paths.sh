#!/usr/bin/env bash
# Decides whether a commit on main needs a deploy. It does, unless every file changed since the
# release the live site serves is on the NEVER_DEPLOYED list below: docs, the native apps, local
# tests and tooling. This file is the one place that list lives.
#
# The list names what never reaches the site, not what does: a path that is not on it deploys.
# So a new folder nobody listed costs one extra deploy, never a stale site.
#
# The base is the release in the live site's /status.json, not the commit before: when a code
# merge's own deploy was skipped because a docs merge landed on top of it, the code is still in
# the range and deploys. That base holds only when the last deploy attempt succeeded and is that
# release: a deploy pushes the backend before it uploads the site, so a failed or stopped deploy
# can leave a newer backend behind an older status.json (scripts/last-deploy.mjs reads the
# attempt). Anything that cannot be read (the attempt, the live release, its commit, the diff)
# means deploy.
#
# Usage:
#   bash scripts/deploy-paths.sh live <live-url> <sha> "<last attempt>"
#       <last attempt> is what scripts/last-deploy.mjs prints. Last line: deploy=true or false.
#   bash scripts/deploy-paths.sh files < changed-paths   the same decision for a list of paths
#   bash scripts/deploy-paths.sh --selftest
set -euo pipefail

self="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"

# Shell patterns; `*` also matches `/`. Test files never enter a bundle: Vite builds only what
# the app imports, and Convex skips any file whose name has more than one dot
# (node_modules/convex/dist/cjs/bundler/index.js, "contains multiple dots"). The test patterns
# name their folders: Vite copies public/ whole, whatever the names. .gitignore is not listed:
# Tailwind skips ignored files when it scans for class names, so it can change the CSS.
NEVER_DEPLOYED=(
  'docs/*'
  'android/*'
  'ios/*'
  'cv/*'
  'blender/*'
  # The README write-up's image tools: Python and a template, read by nothing the build runs.
  'tools/writeup/*'
  'e2e/*'
  '.github/*'
  '.claude/*'
  '.entire/*'
  'README.md'
  'data/README.md'
  'hackathon.md'
  'AGENTS.md'
  'SECURITY.md'
  'LICENSE'
  'src/*.test.ts'
  'src/*.test.tsx'
  'convex/*.test.ts'
  'kernel/*.test.ts'
  'data/*.test.ts'
  'eslint.config.js'
  '.prettierrc.json'
  '.prettierignore'
  '.gitleaks.toml'
  '.gitleaksignore'
  'playwright.config.ts'
  'vitest.config.ts'
  'vite.config.test.ts'
)

# Paths inside a NEVER_DEPLOYED pattern that still deploy. The deploy workflow builds and ships
# the site (its build env, its smoke step, its deploy key name), so a change to it alone must
# show on the live site at once, not at the next code merge.
ALWAYS_DEPLOYED=(
  '.github/workflows/deploy.yml'
)

# Succeeds when the path never reaches the deployed site.
never_deployed() {
  local p
  for p in "${ALWAYS_DEPLOYED[@]}"; do
    if [ "$1" = "$p" ]; then return 1; fi
  done
  for p in "${NEVER_DEPLOYED[@]}"; do
    # shellcheck disable=SC2053 # the right side is a pattern on purpose
    if [[ "$1" == $p ]]; then return 0; fi
  done
  return 1
}

# Reads changed paths on stdin, one a line (the last may have no newline). Prints the ones that
# deploy, how many it read, then the decision. An empty list deploys: running a deploy again
# for the same commit re-runs its smoke suite.
decide() {
  local f n=0 deploy=0
  while IFS= read -r f || [ -n "$f" ]; do
    [ -n "$f" ] || continue
    n=$((n + 1))
    if ! never_deployed "$f"; then
      deploy=$((deploy + 1))
      if [ "$deploy" -le 20 ]; then echo "deploys: $f"; fi
    fi
  done
  echo "read=$n"
  if [ "$n" -eq 0 ]; then
    echo "No changed files to compare: deploying."
    echo "deploy=true"
  elif [ "$deploy" -gt 0 ]; then
    echo "$deploy of $n changed files reach the site."
    echo "deploy=true"
  else
    echo "None of the $n changed files reach the site (scripts/deploy-paths.sh, NEVER_DEPLOYED)."
    echo "deploy=false"
  fi
}

# Prints the 40-character sha in a status.json body on stdin, or nothing.
status_sha() {
  grep -oE '"sha"[[:space:]]*:[[:space:]]*"[0-9a-f]{40}"' | sed -n 1p | grep -oE '[0-9a-f]{40}' || true
}

# Compares the live site's release with <sha>.
live() {
  local url="$1" sha="$2" last="$3" body served files
  if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
    echo "\"$sha\" is not a full 40-character commit sha." >&2
    return 2
  fi
  if ! body="$(curl -fsS --max-time 10 "$url/status.json?deploy-paths=1")"; then
    echo "Could not read $url/status.json: deploying."
    echo "deploy=true"
    return 0
  fi
  served="$(printf '%s' "$body" | status_sha)"
  if [ -z "$served" ]; then
    echo "$url/status.json names no commit: deploying."
    echo "deploy=true"
    return 0
  fi
  echo "The live site serves $served."
  if [ "$last" != "$served success" ]; then
    echo "The last deploy attempt is \"$last\", not a success of $served: deploying."
    echo "deploy=true"
    return 0
  fi
  if ! git cat-file -e "$served^{commit}" 2>/dev/null &&
    ! git fetch -q --depth=1 origin "$served" 2>/dev/null; then
    echo "Could not fetch $served: deploying."
    echo "deploy=true"
    return 0
  fi
  # --no-renames lists a moved file at both paths: a site file moved into docs/ is a change to
  # the site, and with rename detection only its new path, under docs/, would be listed.
  if ! files="$(git diff --name-only --no-renames "$served" "$sha")"; then
    echo "Could not compare $served with $sha: deploying."
    echo "deploy=true"
    return 0
  fi
  printf '%s\n' "$files" | decide
}

# Asserts that a list of paths (one a line, no final newline) gives the expected decision, and
# that every path in it was read: a dropped path must not pass for the right answer.
expect_decision() {
  local want="$1" label="$2" list="$3" out got read lines=0
  if [ -n "$list" ]; then lines="$(printf '%s\n' "$list" | grep -c .)"; fi
  out="$(printf '%s' "$list" | decide)"
  got="$(printf '%s\n' "$out" | tail -1)"
  read="$(printf '%s\n' "$out" | grep -E '^read=' | cut -d= -f2)"
  if [ "$got" = "deploy=$want" ] && [ "$read" = "$lines" ]; then
    echo "ok: $label"
  else
    echo "FAIL: $label: want deploy=$want after $lines paths, got $got after ${read:-?}" >&2
    fails=$((fails + 1))
  fi
}

selftest() {
  fails=0
  expect_decision false "docs only" $'docs/data-flow.md\nREADME.md\nhackathon.md\ndata/README.md'
  expect_decision true "a data file beside the data README" $'data/snapshots/ga-chastain-frey/manifest.json'
  expect_decision false "tests and local e2e only" \
    $'convex/photon.test.ts\nsrc/components/HereNow.test.tsx\ne2e/header.spec.ts'
  expect_decision false "workflows and tooling only" $'.github/workflows/ci.yml\neslint.config.js'
  expect_decision false "the write-up image tools only" \
    $'tools/writeup/build.py\ntools/writeup/boards.css\ntools/writeup/index.template.txt'
  expect_decision true "the write-up image tools beside the deploy script" \
    $'tools/writeup/build.py\nscripts/deploy.sh'
  expect_decision true "a tools folder nobody listed" $'tools/other/thing.py'
  expect_decision true "a backend file" $'convex/photonData.ts'
  expect_decision true "a site file among docs" $'docs/FREEZE.md\nsrc/components/HereNow.tsx'
  expect_decision true "the Convex app config (two dots, not a test)" $'convex/convex.config.ts'
  expect_decision true "a live smoke test" $'e2e-live/console.spec.ts'
  expect_decision true "the deploy script" $'scripts/deploy.sh'
  expect_decision true "the deploy workflow alone" $'.github/workflows/deploy.yml'
  expect_decision true "a Markdown file inside src" $'src/notes.md'
  expect_decision true "a folder nobody listed" $'newfolder/thing.txt'
  expect_decision true "a file in public/ named like a test (Vite copies public/ whole)" \
    $'public/demo.test.ts'
  expect_decision true "the gitignore (Tailwind skips ignored files when it builds the CSS)" \
    $'.gitignore'
  expect_decision true "no changed files" ''

  local sample='{"sha":"0123456789abcdef0123456789abcdef01234567","builtAt":"x"}'
  if [ "$(printf '%s' "$sample" | status_sha)" = "0123456789abcdef0123456789abcdef01234567" ] &&
    [ -z "$(printf '%s' '{"sha":"short"}' | status_sha)" ]; then
    echo "ok: status.json sha read, a short one refused"
    # `head` in place of `sed` stops reading early, and the writer's failure would end the script.
    local many
    many="$(for _ in $(seq 1 20000); do printf '%s\n' "$sample"; done)"
    if [ "$(printf '%s' "$many" | status_sha)" = "0123456789abcdef0123456789abcdef01234567" ] &&
      printf '%s' "$many" | status_sha > /dev/null; then
      echo "ok: status.json sha read from a very long answer"
    else
      echo "FAIL: a very long status.json answer is not read" >&2
      fails=$((fails + 1))
    fi
  else
    echo "FAIL: status.json sha parsing" >&2
    fails=$((fails + 1))
  fi

  # The range starts at the live release: code in a commit whose own deploy was skipped still
  # deploys when the docs commit on top of it is compared with the live release.
  local repo
  repo="$(mktemp -d)"
  (
    cd "$repo"
    git init -q
    git config user.email selftest@example.invalid
    git config user.name selftest
    mkdir -p docs convex
    echo a > docs/a.md && git add . && git commit -qm live
    echo b > convex/b.ts && git add . && git commit -qm code
    echo c > docs/c.md && git add . && git commit -qm docs
  )
  local live_sha code_sha docs_sha
  live_sha="$(git -C "$repo" rev-parse HEAD~2)"
  code_sha="$(git -C "$repo" rev-parse HEAD~1)"
  docs_sha="$(git -C "$repo" rev-parse HEAD)"
  local from_live from_code
  from_live="$(git -C "$repo" diff --name-only "$live_sha" "$docs_sha" | decide | tail -1)"
  from_code="$(git -C "$repo" diff --name-only "$code_sha" "$docs_sha" | decide | tail -1)"
  if [ "$from_live" = "deploy=true" ] && [ "$from_code" = "deploy=false" ]; then
    echo "ok: a skipped code commit under a docs commit deploys from the live release"
  else
    echo "FAIL: range from live release gave $from_live, from the code commit $from_code" >&2
    fails=$((fails + 1))
  fi

  # The live mode end to end, with a stub curl that serves a chosen status.json or fails.
  local bin
  bin="$(mktemp -d)"
  cat >"$bin/curl" <<'STUB'
#!/usr/bin/env bash
[ -n "${STUB_FAIL:-}" ] && exit 22
printf '%s' "$STUB_BODY"
STUB
  chmod +x "$bin/curl"
  expect_live() {
    local want="$1" label="$2" body="$3" fail="${4:-}" head="${5:-$docs_sha}" last="${6:-}" got
    # Unless a case says otherwise, the last deploy attempt succeeded and is the live release.
    [ -n "$last" ] || last="$(printf '%s' "$body" | status_sha) success"
    got="$(cd "$repo" && PATH="$bin:$PATH" STUB_BODY="$body" STUB_FAIL="$fail" \
      bash "$self" live https://example.invalid "$head" "$last" | tail -1)"
    if [ "$got" = "deploy=$want" ]; then
      echo "ok: live: $label"
    else
      echo "FAIL: live: $label: want deploy=$want, got $got" >&2
      fails=$((fails + 1))
    fi
  }
  expect_live true "the live release is before the code commit" "{\"sha\":\"$live_sha\"}"
  expect_live false "the live release already has the code" "{\"sha\":\"$code_sha\"}"
  expect_live true "the live site serves this commit (a re-run)" "{\"sha\":\"$docs_sha\"}"
  expect_live true "status.json cannot be read" "" 1
  expect_live true "status.json names no commit" '{"ok":true}'
  expect_live true "the live release is not in this repo and cannot be fetched" \
    '{"sha":"0123456789abcdef0123456789abcdef01234567"}'
  # A site file moved into docs/ removes it from the site, so it deploys.
  local moved_sha
  moved_sha="$(cd "$repo" && git mv convex/b.ts docs/b.ts && git commit -qm move && git rev-parse HEAD)"
  expect_live true "a site file moved into docs" "{\"sha\":\"$docs_sha\"}" "" "$moved_sha"
  # A deploy pushes the backend before it uploads the site, so after a failed or stopped deploy
  # the backend can be newer than status.json says. A revert plus docs then diffs as docs only.
  expect_live true "the last attempt was the live release, and it failed" \
    "{\"sha\":\"$code_sha\"}" "" "$docs_sha" "$code_sha failure"
  expect_live true "a later deploy attempt was stopped after the live release" \
    "{\"sha\":\"$code_sha\"}" "" "$docs_sha" "$moved_sha cancelled"
  expect_live true "a later deploy attempt succeeded but status.json is older" \
    "{\"sha\":\"$code_sha\"}" "" "$docs_sha" "$moved_sha success"
  expect_live true "no deploy attempt in the recent runs" "{\"sha\":\"$code_sha\"}" "" "$docs_sha" "none"
  expect_live true "the deploy history cannot be read" "{\"sha\":\"$code_sha\"}" "" "$docs_sha" "unreadable"
  python3 -c 'import shutil,sys; [shutil.rmtree(d) for d in sys.argv[1:]]' "$repo" "$bin"

  # Every pattern still matches a tracked file, so none is a typo that never fires.
  local p f matched tracked
  tracked="$(git ls-files)"

  # Tailwind builds the CSS from class names it finds in files. Docs, tests and tooling skip the
  # deploy only because src/index.css limits that search to src without its tests.
  local css line
  css="$(git rev-parse --show-toplevel)/src/index.css"
  for line in '@import "tailwindcss" source(".");' '@source not "./**/*.test.ts";' \
    '@source not "./**/*.test.tsx";'; do
    if ! grep -qxF "$line" "$css"; then
      echo "FAIL: src/index.css lacks the line: $line" >&2
      fails=$((fails + 1))
    fi
  done

  for p in "${NEVER_DEPLOYED[@]}"; do
    matched=0
    while IFS= read -r f; do
      # shellcheck disable=SC2053
      if [[ "$f" == $p ]]; then
        matched=1
        break
      fi
    done <<<"$tracked"
    if [ "$matched" -eq 0 ]; then
      echo "FAIL: pattern '$p' matches no tracked file" >&2
      fails=$((fails + 1))
    fi
  done
  for p in "${ALWAYS_DEPLOYED[@]}"; do
    # Not `printf ... | grep -q`: grep stops reading at the match, printf can then die of
    # SIGPIPE, and pipefail reports a tracked file as missing.
    if ! grep -qxF "$p" <<<"$tracked"; then
      echo "FAIL: always-deployed path '$p' is not a tracked file" >&2
      fails=$((fails + 1))
    fi
  done
  echo "checked ${#NEVER_DEPLOYED[@]} patterns and ${#ALWAYS_DEPLOYED[@]} exceptions against $(printf '%s\n' "$tracked" | wc -l | tr -d ' ') tracked files"

  if [ "$fails" -gt 0 ]; then
    echo "deploy-paths selftest: $fails failed" >&2
    return 1
  fi
  echo "deploy-paths selftest: all passed"
}

case "${1:-}" in
  live)
    [ $# -eq 4 ] || { echo "usage: $0 live <live-url> <sha> <last deploy attempt>" >&2; exit 2; }
    live "$2" "$3" "$4"
    ;;
  files) decide ;;
  --selftest) selftest ;;
  *)
    echo "usage: $0 live <live-url> <sha> | files < paths | --selftest" >&2
    exit 2
    ;;
esac

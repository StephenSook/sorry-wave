#!/usr/bin/env bash
# Pre-publish guard for this public repository.
#
# Walks every file git would publish (tracked plus untracked files that
# .gitignore does not exclude) and fails when it finds:
#   - private planning files or anything under research/
#   - real env files (only .env.example and .env.production may be committed)
#   - Georgia DOT crash rows (data/snapshots/ga-*/records.json stay private
#     until the agency confirms reuse terms; only manifests are committed)
#   - strings shaped like live credentials
#   - a non-public variable name in .env.production
# It also fails when it walks fewer files than a floor, so an empty or broken
# walk can never report clean.
#
# Usage:
#   bash scripts/check-public.sh             check this repository
#   bash scripts/check-public.sh --selftest  prove the guard can fail
set -euo pipefail

MIN_FILES="${CHECK_PUBLIC_MIN_FILES:-20}"
SELF="scripts/check-public.sh"

forbidden_name_re='(^|/)(RIVAL-GATES|SORRY-WAVE-PLAN|BUILDER-BRIEF|LOCKED-IDEA|CRITERIA|EXTRA-MILE)\.md$'
forbidden_path_re='^research/|(^|/)\.env(\.[A-Za-z0-9_-]+)?$|^data/snapshots/ga-[^/]+/records\.json$'
allowed_env_re='(^|/)\.env\.(example|production)$'
# Credential shapes. Patterns, not values: the guard never names a secret.
secret_re='sk_(test|live)_[A-Za-z0-9]{16,}|sntry[su]_[A-Za-z0-9_=+/]{20,}|(prod|dev|preview):[a-z]+-[a-z]+-[0-9]+\|[A-Za-z0-9=+/_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{30,}'

check_repo() {
  local root="$1"
  local failures=0
  local count=0 has_src=0
  local files=()

  while IFS= read -r -d '' f; do
    [ -f "$root/$f" ] || continue
    files+=("$f")
    if [[ "$f" == src/* ]]; then has_src=1; fi
  done < <(git -C "$root" ls-files -z --cached --others --exclude-standard -- . ":(exclude)$SELF")
  count=${#files[@]}

  if [ "$count" -lt "$MIN_FILES" ]; then
    echo "FAIL: walked $count files, fewer than the floor of $MIN_FILES." >&2
    return 1
  fi

  if [ "$has_src" -eq 0 ]; then
    echo "FAIL: no source files under src/." >&2
    return 1
  fi

  local f
  for f in "${files[@]}"; do
    if [[ "$f" =~ $forbidden_name_re ]]; then
      echo "FAIL: private planning file would be published: $f" >&2
      failures=$((failures + 1))
    fi
    if [[ "$f" =~ $forbidden_path_re ]] && ! [[ "$f" =~ $allowed_env_re ]]; then
      echo "FAIL: private path would be published: $f" >&2
      failures=$((failures + 1))
    fi
    if grep -I -q -E -e "$secret_re" -- "$root/$f"; then
      echo "FAIL: credential-shaped string in: $f" >&2
      failures=$((failures + 1))
    fi
  done

  if [ -f "$root/.env.production" ]; then
    # No -q: grep would stop at the first bad name, the grep before it could then fail to
    # write, and pipefail would turn the find into a pass.
    if grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$root/.env.production" |
      grep -v -E '^VITE_[A-Z0-9_]+=' > /dev/null; then
      echo "FAIL: .env.production holds a variable that is not VITE_ (public build-time only)." >&2
      failures=$((failures + 1))
    fi
  fi

  if [ "$failures" -gt 0 ]; then
    echo "check-public: $failures problem(s) in $count files." >&2
    return 1
  fi
  echo "check-public: clean, $count files walked."
}

selftest() {
  local tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  git -C "$tmp" init -q
  mkdir -p "$tmp/scripts" "$tmp/src"
  local i
  for i in $(seq 1 25); do
    echo "export const n$i = $i;" > "$tmp/src/f$i.ts"
  done

  local ok=0
  expect() {
    local want="$1" label="$2" got=0
    check_repo "$tmp" > /dev/null 2>&1 || got=1
    if [ "$got" -eq "$want" ]; then
      echo "selftest ok: $label"
    else
      echo "selftest FAILED: $label (want exit $want, got $got)" >&2
      ok=1
    fi
  }

  expect 0 "clean tree passes"
  mv "$tmp/src" "$tmp/other"
  expect 1 "missing src fails above the file floor"
  mv "$tmp/other" "$tmp/src"

  echo "notes" > "$tmp/RIVAL-GATES.md"
  expect 1 "planted RIVAL-GATES.md fails"
  rm "$tmp/RIVAL-GATES.md"

  mkdir -p "$tmp/research"
  echo "x" > "$tmp/research/notes.md"
  expect 1 "planted research/ file fails"
  rm -r "$tmp/research"

  printf 'const k = "sk_test_%s";\n' "AbCdEfGhIjKlMnOpQrStUv" > "$tmp/src/key.ts"
  expect 1 "planted credential-shaped string fails"
  rm "$tmp/src/key.ts"

  echo "SECRET=1" > "$tmp/.env.local"
  expect 1 "planted .env.local fails"
  rm "$tmp/.env.local"

  mkdir -p "$tmp/data/snapshots/ga-test"
  echo "[]" > "$tmp/data/snapshots/ga-test/records.json"
  expect 1 "planted Georgia records.json fails"
  rm -r "$tmp/data"

  echo "VITE_SENTRY_DSN=https://example.invalid/1" > "$tmp/.env.production"
  expect 0 ".env.production with only VITE_ names passes"
  echo "CONVEX_DEPLOY_KEY=abc" >> "$tmp/.env.production"
  expect 1 ".env.production with a non-VITE name fails"
  {
    echo "INTERNAL_ONLY=1"
    for i in $(seq 1 20000); do echo "VITE_N$i=$i"; done
  } > "$tmp/.env.production"
  expect 1 "a non-VITE name above a long list of VITE_ names fails"
  rm "$tmp/.env.production"

  rm "$tmp"/src/f*.ts
  expect 1 "walk below the file floor fails"

  return "$ok"
}

if [ "${1:-}" = "--selftest" ]; then
  selftest
else
  check_repo "$(git rev-parse --show-toplevel)"
fi

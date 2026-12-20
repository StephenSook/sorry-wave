#!/usr/bin/env bash
# Fails when the committed convex/_generated files are not what Convex generates from convex/.
# A new file in convex/ changes api.d.ts. Forget to commit that, and nothing else in CI notices.
#
# The end-to-end job already runs `convex dev`, which generates the files again, so this adds no
# second codegen run. But Convex writes a file only when its text changes, so a clean tree after
# the run could also mean that nothing was generated. So the job runs this script twice:
#   bash scripts/check-generated.sh --spoil   before: adds a line to api.d.ts that Convex must
#                                             remove, and checks that git sees it
#   npm run e2e
#   bash scripts/check-generated.sh           after: the line must be gone and nothing changed
# Only api.d.ts is spoiled: it holds types alone, so no page or build ever loads the line.
#
# To fix a failure: run `npm run dev:backend` once, then commit convex/_generated.
# Usage: bash scripts/check-generated.sh [--spoil | --selftest]
set -euo pipefail

dir="convex/_generated"
file="$dir/api.d.ts"
mark="// spoiled by scripts/check-generated.sh"

# New files count too, which `git diff` would miss.
changed() { git status --porcelain --untracked-files=all -- "$dir"; }

spoil() {
  local before
  before="$(changed)"
  if [ -n "$before" ]; then
    printf '%s already has changes that are not committed:\n%s\n' "$dir" "$before" >&2
    return 1
  fi
  printf '%s\n' "$mark" >>"$file"
  if [ -z "$(changed)" ]; then
    echo "git does not see the line added to $file, so this check could not fail." >&2
    return 1
  fi
  echo "check-generated: spoiled $file; Convex must write it again."
}

check() {
  local after
  if grep -qF "$mark" "$file"; then
    echo "$file was not generated again, so nothing was checked. Run --spoil, then convex dev." >&2
    return 1
  fi
  after="$(changed)"
  if [ -n "$after" ]; then
    printf '%s is out of date. Run npm run dev:backend once and commit it:\n%s\n' "$dir" "$after" >&2
    git --no-pager diff -- "$dir" >&2
    return 1
  fi
  echo "check-generated: $(git ls-files -- "$dir" | wc -l | tr -d ' ') files match what Convex generates."
}

selftest() {
  local failed=0
  root="$(mktemp -d)" # not local: the trap reads it after this function ends
  trap 'rm -rf "$root"' EXIT
  cd "$root"
  git init -q
  mkdir -p "$dir"
  echo "types" >"$file"
  echo "server" >"$dir/server.js"
  git add . && git -c user.name=t -c user.email=t@example.com commit -q -m t
  expect() { # want (pass|fail), label, command
    local want="$1" label="$2" got=pass
    shift 2
    "$@" >/dev/null 2>&1 || got=fail
    if [ "$got" = "$want" ]; then echo "selftest ok: $label"; else
      echo "selftest FAILED: $label: $got, want $want" >&2
      failed=1
    fi
  }
  expect pass "a clean tree can be spoiled" spoil
  expect fail "a spoiled file that nothing generated again" check
  expect fail "a tree that already has changes cannot be spoiled" spoil
  echo "types" >"$file"
  expect pass "the same files, generated again" check
  echo "types of a new module" >"$file"
  expect fail "a committed file that is out of date" check
  echo "types" >"$file"
  echo "new" >"$dir/new.js"
  expect fail "a generated file that is not committed" check
  return "$failed"
}

case "${1:-}" in
--spoil) spoil ;;
--selftest) selftest ;;
"") check ;;
*)
  echo "Usage: bash scripts/check-generated.sh [--spoil | --selftest]" >&2
  exit 2
  ;;
esac

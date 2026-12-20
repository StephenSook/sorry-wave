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
# The second run fails when no --spoil came before it, since it would then prove nothing.
# Only api.d.ts is spoiled: it holds types alone, so no page or build ever loads the line.
#
# To fix an out-of-date file: run `npm run dev:backend` once, then commit convex/_generated.
# Usage: bash scripts/check-generated.sh [--spoil | --selftest]
set -euo pipefail

dir="convex/_generated"
file="$dir/api.d.ts"
mark="// spoiled by scripts/check-generated.sh"
cd "$(git rev-parse --show-toplevel)" # the paths above start at the top of the repo

# Set by --spoil and cleared by a check that passes. It is inside .git, so it is never committed.
spoiled() { git rev-parse --git-path check-generated-spoiled; }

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
  touch "$(spoiled)"
  echo "check-generated: spoiled $file; Convex must write it again."
}

check() {
  local after count
  if [ ! -e "$(spoiled)" ]; then
    echo "No --spoil came before this, so a clean tree would prove nothing. Run --spoil, then convex dev." >&2
    return 1
  fi
  if [ ! -s "$file" ]; then
    echo "$file is missing or empty." >&2
    return 1
  fi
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
  count="$(git ls-files -- "$dir" | wc -l | tr -d ' ')"
  if [ "$count" -eq 0 ]; then
    echo "git tracks no file in $dir, so nothing was compared." >&2
    return 1
  fi
  rm -f "$(spoiled)"
  echo "check-generated: $count files match what Convex generates."
}

selftest() {
  local failed=0
  root="$(mktemp -d)" # not local: the trap reads it after this function ends
  trap 'rm -rf "$root"' EXIT
  cd "$root"
  git init -q
  save() { git add . && git -c user.name=t -c user.email=t@example.com commit -q -m t; }
  mkdir -p "$dir"
  echo "types" >"$file"
  echo "server" >"$dir/server.js"
  save
  expect() { # want (pass|fail), what the output must say, label, command
    local want="$1" says="$2" label="$3" got=pass out
    shift 3
    out="$("$@" 2>&1)" || got=fail
    if [ "$got" = "$want" ] && [[ "$out" == *"$says"* ]]; then echo "selftest ok: $label"; else
      echo "selftest FAILED: $label: $got, want $want and \"$says\", got: $out" >&2
      failed=1
    fi
  }
  expect fail "No --spoil came before" "a check with no --spoil before it" check
  expect pass "spoiled $file" "a clean tree can be spoiled" spoil
  expect fail "was not generated again" "a spoiled file that nothing generated again" check
  expect fail "not committed" "a tree that already has changes cannot be spoiled" spoil
  echo "types of a new module" >"$file"
  expect fail "out of date" "a committed file that is out of date" check
  echo "types" >"$file"
  echo "new" >"$dir/new.js"
  expect fail "out of date" "a generated file that is not committed" check
  rm "$dir/new.js"
  expect pass "2 files match" "the same files, generated again" check
  expect fail "No --spoil came before" "a second check on one --spoil" check
  expect pass "spoiled $file" "spoiled a second time" spoil
  rm -r "$dir"
  expect fail "missing or empty" "a folder that is gone" check
  save
  mkdir -p "$dir" && echo "types" >"$file" && echo "$dir" >.git/info/exclude
  expect fail "git tracks no file" "a folder that git ignores" check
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

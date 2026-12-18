#!/usr/bin/env bash
# Checks that the commit the live site names in its /status.json is on main, then checks it out,
# so the daily Live run (.github/workflows/live.yml) tests the release the site serves with that
# release's own suite. Only a commit on main's first-parent line runs: one that main pointed at,
# as every deploy is. Never one from an unmerged branch, nor a commit inside a merged pull request
# (an ancestor of main that main never pointed at, often with older tests), nor one from a fork
# (GitHub serves a fork's commits from the parent repository by SHA), nor a made-up SHA. So a
# wrong or forged /status.json can only fail the run, never pick its code.
#
# Limits, both on the safe side: main moved by a manual fast-forward push to a merge whose
# second parent is the deployed release would fail the run until the next deploy (merges here go
# through `gh pr merge --merge`, whose first parent is main); and a push of several linear commits
# makes each of them acceptable, though main pointed only at the last. Each is still a commit a
# maintainer put on main.
#
# live.yml checks out main with its full history first, so this file is main's copy.
#
# Usage:
#   bash scripts/release-on-main.sh <sha> [<main ref>]   main ref defaults to HEAD
#   bash scripts/release-on-main.sh --check <sha> [<main ref>]   the check alone, no checkout
#   bash scripts/release-on-main.sh --selftest
set -euo pipefail

on_main() {
  local sha="$1" main="${2:-HEAD}"
  if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
    echo "status.json names \"$sha\", which is not a full commit SHA." >&2
    return 1
  fi
  local line
  # main's first-parent line, read whole before matching: no pipe can cut it short.
  if ! line="$(git rev-list --first-parent "$main" 2>/dev/null)" ||
    [[ $'\n'"$line"$'\n' != *$'\n'"$sha"$'\n'* ]]; then
    echo "status.json names $sha, which is not on main." >&2
    return 1
  fi
}

selftest() {
  local repo fails=0 base main branch made_up inside merged
  repo=$(mktemp -d)
  (
    cd "$repo"
    git init -q -b main
    git config user.email selftest@example.invalid
    git config user.name selftest
    git config commit.gpgsign false
    git config core.hooksPath "$repo/no-hooks"
    git commit -q --allow-empty -m one
    git commit -q --allow-empty -m two
    git checkout -q -b unmerged
    git commit -q --allow-empty -m unmerged
    git checkout -q main
    git checkout -q -b pull
    git commit -q --allow-empty -m "inside a pull request"
    git commit -q --allow-empty -m "pull request head"
    git checkout -q main
    git merge -q --no-ff -m "merge the pull request" pull
  )
  base=$(git -C "$repo" rev-parse main~1)
  main=$(git -C "$repo" rev-parse main)
  branch=$(git -C "$repo" rev-parse unmerged)
  inside=$(git -C "$repo" rev-parse pull~1)
  merged=$(git -C "$repo" rev-parse pull)
  made_up=$(printf '%040d' 7)

  # expect <want exit: 0 or 1> <sha> <what it proves>
  expect() {
    local got
    if (cd "$repo" && on_main "$2" main) 2>"$repo.err"; then got=0; else got=1; fi
    if [ "$got" -eq "$1" ]; then
      echo "ok: $3"
    else
      echo "FAIL: $3 (exit $got, want $1): $(cat "$repo.err")"
      fails=$((fails + 1))
    fi
  }
  expect 0 "$main" "main's newest commit (a merge) passes"
  expect 0 "$base" "an older commit on main's first-parent line passes"
  expect 1 "$branch" "a commit on an unmerged branch fails"
  expect 1 "$inside" "a commit inside a merged pull request fails"
  expect 1 "$merged" "a merged pull request's own head, which main never pointed at, fails"
  expect 1 "$made_up" "a made-up 40-character SHA fails"
  expect 1 "${main:0:12}" "a short SHA fails"
  expect 1 "" "no SHA fails"
  # The failure explains itself.
  (cd "$repo" && on_main "$branch" main) 2>"$repo.err" || true
  if grep -qF "status.json names $branch, which is not on main." "$repo.err"; then
    echo "ok: the failure names the SHA and says it is not on main"
  else
    echo "FAIL: unexpected message: $(cat "$repo.err")"
    fails=$((fails + 1))
  fi
  rm -rf "$repo" "$repo.err"
  if [ "$fails" -ne 0 ]; then
    echo "selftest: $fails failure(s)"
    return 1
  fi
  echo "selftest: all passed"
}

if [ "${1:-}" = "--selftest" ]; then
  selftest
  exit
fi
if [ "${1:-}" = "--check" ]; then
  on_main "${2:-}" "${3:-HEAD}"
  exit
fi
[ $# -ge 1 ] || {
  echo "usage: bash scripts/release-on-main.sh <sha> [<main ref>] | --selftest" >&2
  exit 64
}
on_main "$1" "${2:-HEAD}"
git -c advice.detachedHead=false checkout -q --detach "$1"
echo "Testing release $1, which is on main."

#!/usr/bin/env bash
# Runs `npm audit signatures`: every installed package must carry a valid npm registry
# signature. A run that fails with EMISSINGSIGNATUREKEY is tried again: up to 3 tries, starting
# 0, 60 and 180 s after the first started (a slow try only shortens the next wait). It fails
# when the last try still fails. Any other failure fails at once, with no retry, and so does a
# try that runs longer than TRY_LIMIT. Every try's output stays in the log.
#
# Why EMISSINGSIGNATUREKEY, and why minutes: on 2026-12-18 CI runs failed with
# "npm error code EMISSINGSIGNATUREKEY" ("@testing-library/jest-dom@8.0.0 has attestations but no
# corresponding public key(s) can be found") at least 8 times between 09:52 and 20:49 UTC, while
# the same lockfile passed locally and on re-runs: the registry's key list briefly did not match
# what a runner fetched. A retry 30 s later failed too, so the tries now spread over 3 minutes.
# A package whose signature is wrong or missing fails with another message, and is never retried.
#
# Time: the last try starts at 180 s and ends by 225 s at most, so the whole audit fits in the
# CI job's 6 minutes with over 2 minutes left for checkout and npm ci (.github/workflows/ci.yml,
# "Registry signatures"). A try takes about 4 s when the registry answers.
# Usage: bash scripts/audit-signatures.sh [--selftest]
set -uo pipefail

# When each try starts, in seconds after the first started.
TRIES_AT=(0 60 180)
# The only error code that is retried.
RETRY_CODE=EMISSINGSIGNATUREKEY
# Seconds one try may run. A try still running then is stopped (exit 142) and fails the audit.
TRY_LIMIT=45
# The npm to run. The selftest points it at a path that does not exist.
NPM=npm

# The clock and the wait: real ones here, fake ones in the selftest.
now() { echo "$SECONDS"; }
pause() { sleep "$1"; }

audit() {
  local i code out total=${#TRIES_AT[@]} wait start
  out=$(mktemp)
  start=$(now)
  for ((i = 0; i < total; i++)); do
    if [ "$i" -gt 0 ]; then
      wait=$((start + TRIES_AT[i] - $(now)))
      if [ "$wait" -gt 0 ]; then
        echo "waiting $wait s, then try $((i + 1)) of $total"
        pause "$wait"
      fi
    fi
    echo "npm audit signatures, try $((i + 1)) of $total, at $(($(now) - start)) s"
    # `or die`: when npm cannot be started at all, perl exits non-zero (errno, or 255) instead of
    # falling off the end of its program with 0, which would read as a pass.
    perl -e 'alarm shift; exec { $ARGV[0] } @ARGV or die "cannot run $ARGV[0]: $!\n"' \
      "$TRY_LIMIT" "$NPM" audit signatures 2>&1 | tee "$out"
    code=${PIPESTATUS[0]}
    echo "try $((i + 1)): exit $code"
    if [ "$code" -eq 0 ]; then
      rm -f "$out"
      return 0
    fi
    if [ "$code" -eq 142 ]; then
      rm -f "$out"
      echo "FAIL: npm audit signatures did not finish within $TRY_LIMIT s; not retried." >&2
      return 1
    fi
    if ! grep -q "$RETRY_CODE" "$out"; then
      rm -f "$out"
      echo "FAIL: npm audit signatures failed with an error other than $RETRY_CODE; not retried." >&2
      return 1
    fi
  done
  rm -f "$out"
  echo "FAIL: npm audit signatures still failed with $RETRY_CODE after $total tries." >&2
  return 1
}

# Runs audit() against a fake npm (first on PATH) and a fake clock, so no test waits minutes.
# $1 lists what each run does, one word per run, the last word repeating: key (fails with
# EMISSINGSIGNATUREKEY), other (fails with another error code), pass, or hang (runs past
# TRY_LIMIT, which is 1 s here). A word may end in @N: that run takes N seconds of the fake
# clock. The fake npm fails with 64 when it is called with anything but `audit signatures`.
# Prints audit()'s output; returns its exit code.
with_fake_npm() {
  local plan="$1" dir code
  dir=$(mktemp -d)
  echo 0 > "$dir/clock"
  cat > "$dir/npm" <<FAKE
#!/usr/bin/env bash
[ "\$*" = "audit signatures" ] || { echo "fake npm: unexpected arguments: \$*" >&2; exit 64; }
runs=\$(( \$(cat "$dir/runs" 2>/dev/null || echo 0) + 1 ))
echo "\$runs" > "$dir/runs"
plan=($plan)
step=\${plan[\$(( runs <= \${#plan[@]} ? runs - 1 : \${#plan[@]} - 1 ))]}
if [[ "\$step" == *@* ]]; then
  echo \$(( \$(cat "$dir/clock") + \${step#*@} )) > "$dir/clock"
  step=\${step%@*}
fi
case "\$step" in
  key) echo "npm error code EMISSINGSIGNATUREKEY (fake)" >&2; exit 1 ;;
  other) echo "npm error code EINTEGRITYSIGNATURE (fake)" >&2; exit 1 ;;
  hang) sleep 3; echo "too late (fake)"; exit 0 ;;
esac
echo "audited 1 package (fake)"
FAKE
  chmod +x "$dir/npm"
  (
    TRY_LIMIT=1
    now() { cat "$dir/clock"; }
    pause() { echo $(($(cat "$dir/clock") + $1)) > "$dir/clock"; }
    PATH="$dir:$PATH"
    audit
  ) 2>&1
  code=$?
  rm -r "$dir"
  return "$code"
}

# expect <plan> <want exit: 0 or 1> <tries it must make> <what it proves>
expect() {
  local plan="$1" want="$2" tries="$3" what="$4" out code made
  out=$(with_fake_npm "$plan")
  code=$?
  made=$(grep -c '^try [0-9]*: exit' <<< "$out")
  if [ "$code" -ne "$want" ] || [ "$made" -ne "$tries" ]; then
    echo "selftest FAILED: $what (plan \"$plan\": exit $code, $made tries; want exit $want, $tries tries)" >&2
    printf '%s\n' "$out" >&2
    return 1
  fi
  echo "selftest ok: $what"
}

# starts <plan> <seconds after the first, one per try> <what it proves>
starts() {
  local plan="$1" want="$2" what="$3" out got
  out=$(with_fake_npm "$plan")
  got=$(grep -oE '^npm audit signatures, try [0-9]+ of [0-9]+, at [0-9]+ s' <<< "$out" |
    grep -oE '[0-9]+ s$' | tr -d ' s' | tr '\n' ' ' | sed 's/ $//')
  if [ "$got" != "$want" ]; then
    echo "selftest FAILED: $what (plan \"$plan\": tries at \"$got\" s; want \"$want\")" >&2
    printf '%s\n' "$out" >&2
    return 1
  fi
  echo "selftest ok: $what"
}

selftest() {
  local ok=0 out
  expect "pass" 0 1 "a passing run passes once" || ok=1
  expect "key pass" 0 2 "a missing key, then a pass, passes" || ok=1
  expect "key key pass" 0 3 "two missing keys, then a pass, passes on the last try" || ok=1
  expect "key" 1 3 "a missing key on every try fails after 3 tries" || ok=1
  expect "other" 1 1 "another error fails at once, with no retry" || ok=1
  expect "key other" 1 2 "a missing key, then another error, fails at that try" || ok=1
  expect "hang" 1 1 "a try that runs past the limit fails at once, with no retry" || ok=1
  # npm that cannot be started: no fake on PATH, and a path that does not exist.
  out=$( (NPM=/nonexistent/sorry-wave-no-npm && audit) 2>&1)
  if [ $? -ne 0 ] && [[ "$out" == *"cannot run"* ]] && [[ "$out" != *"try 1: exit 0"* ]] &&
    [ "$(grep -c '^try [0-9]*: exit' <<< "$out")" -eq 1 ]; then
    echo "selftest ok: npm that cannot be started fails the audit"
  else
    echo "selftest FAILED: npm that cannot be started did not fail the audit" >&2
    printf '%s\n' "$out" >&2
    ok=1
  fi
  out=$(with_fake_npm "hang")
  if [[ "$out" == *"did not finish within 1 s"* ]]; then
    echo "selftest ok: a try past the limit says so"
  else
    echo "selftest FAILED: a try past the limit does not say so" >&2
    ok=1
  fi
  starts "key" "0 60 180" "quick tries start at 0, 60 and 180 s" || ok=1
  starts "key@50" "0 60 180" "a 50 s try only shortens the next wait" || ok=1
  starts "key@90" "0 90 180" "a 90 s try is followed at once, and the last still starts at 180 s" || ok=1
  starts "key@200" "0 200 400" "a try that outlasts the schedule is followed at once" || ok=1
  return "$ok"
}

if [ "${1:-}" = "--selftest" ]; then selftest; else audit; fi

#!/usr/bin/env bash
# Runs `npm audit signatures`: every installed package must carry a valid npm registry
# signature. A run that fails with EMISSINGSIGNATUREKEY is tried again: up to 3 tries, starting
# 0, 60 and 180 s after the first. It fails when the last try still fails. Any other failure
# fails at once, with no retry. Every try's output stays in the log.
#
# Why EMISSINGSIGNATUREKEY, and why minutes: on 2026-12-18 CI runs failed with
# "npm error code EMISSINGSIGNATUREKEY" ("@testing-library/jest-dom@8.0.0 has attestations but no
# corresponding public key(s) can be found") at least 8 times between 09:52 and 20:49 UTC, while
# the same lockfile passed locally and on re-runs: the registry's key list briefly did not match
# what a runner fetched. A retry 30 s later failed too, so the tries now spread over 3 minutes.
# A package whose signature is wrong or missing fails with another message, and is never retried.
# Usage: bash scripts/audit-signatures.sh [--selftest]
set -uo pipefail

# When each try starts, in seconds after the first.
TRIES_AT=(0 60 180)
# The only error code that is retried.
RETRY_CODE=EMISSINGSIGNATUREKEY
# Seconds slept per second of the schedule: 1, or 0 in the selftest.
scale=1

audit() {
  local i code out total=${#TRIES_AT[@]} wait
  out=$(mktemp)
  for ((i = 0; i < total; i++)); do
    if [ "$i" -gt 0 ]; then
      wait=$((TRIES_AT[i] - TRIES_AT[i - 1]))
      echo "waiting $wait s, then try $((i + 1)) of $total"
      sleep $((wait * scale))
    fi
    echo "npm audit signatures, try $((i + 1)) of $total"
    npm audit signatures 2>&1 | tee "$out"
    code=${PIPESTATUS[0]}
    echo "try $((i + 1)): exit $code"
    if [ "$code" -eq 0 ]; then
      rm -f "$out"
      return 0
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

# Runs audit() against a fake npm (first on PATH). $1 lists what each run does, one word per
# run, the last word repeating: key (fails with EMISSINGSIGNATUREKEY), other (fails with
# another error code), pass. The fake npm fails with 64 when it is called with anything but
# `audit signatures`. Prints audit()'s output; returns its exit code.
with_fake_npm() {
  local plan="$1" dir code
  dir=$(mktemp -d)
  cat > "$dir/npm" <<FAKE
#!/usr/bin/env bash
[ "\$*" = "audit signatures" ] || { echo "fake npm: unexpected arguments: \$*" >&2; exit 64; }
runs=\$(( \$(cat "$dir/runs" 2>/dev/null || echo 0) + 1 ))
echo "\$runs" > "$dir/runs"
plan=($plan)
step=\${plan[\$(( runs <= \${#plan[@]} ? runs - 1 : \${#plan[@]} - 1 ))]}
case "\$step" in
  key) echo "npm error code EMISSINGSIGNATUREKEY (fake)" >&2; exit 1 ;;
  other) echo "npm error code EINTEGRITYSIGNATURE (fake)" >&2; exit 1 ;;
esac
echo "audited 1 package (fake)"
FAKE
  chmod +x "$dir/npm"
  (scale=0; PATH="$dir:$PATH"; audit) 2>&1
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

selftest() {
  local ok=0 out
  expect "pass" 0 1 "a passing run passes once" || ok=1
  expect "key pass" 0 2 "a missing key, then a pass, passes" || ok=1
  expect "key key pass" 0 3 "two missing keys, then a pass, passes on the last try" || ok=1
  expect "key" 1 3 "a missing key on every try fails after 3 tries" || ok=1
  expect "other" 1 1 "another error fails at once, with no retry" || ok=1
  expect "key other" 1 2 "a missing key, then another error, fails at that try" || ok=1
  # The schedule in the log: waits of 60, then 120 s, so the tries start at 0, 60 and 180 s.
  out=$(with_fake_npm "key")
  if [[ "$out" != *"waiting 60 s, then try 2 of 3"* || "$out" != *"waiting 120 s, then try 3 of 3"* ]]; then
    echo "selftest FAILED: the tries do not start at 0, 60 and 180 s" >&2
    ok=1
  else
    echo "selftest ok: the tries start at 0, 60 and 180 s"
  fi
  return "$ok"
}

if [ "${1:-}" = "--selftest" ]; then selftest; else audit; fi

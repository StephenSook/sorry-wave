#!/usr/bin/env bash
# Runs `npm audit signatures`: every installed package must carry a valid npm registry
# signature. If it fails, it runs once more after 30 s, and fails when that second run fails
# too. Both runs' output stays in the log.
#
# Why one retry: on 2026-12-18 two CI runs failed with EMISSINGSIGNATUREKEY
# ("@testing-library/jest-dom@8.0.0 has attestations but no corresponding public key(s) can be
# found") while the same lockfile passed locally, on main in between, and on the next run. A
# key list that a runner briefly cannot match is the registry's fault; a package whose
# signature is wrong fails both runs.
# Usage: bash scripts/audit-signatures.sh [--selftest]
set -uo pipefail

wait_s=30

audit() {
  local attempt code
  for attempt in 1 2; do
    echo "npm audit signatures, attempt $attempt of 2"
    npm audit signatures
    code=$?
    echo "attempt $attempt: exit $code"
    if [ "$code" -eq 0 ]; then return 0; fi
    if [ "$attempt" -eq 1 ]; then
      echo "waiting $wait_s s, then once more"
      sleep "$wait_s"
    fi
  done
  echo "FAIL: npm audit signatures failed twice." >&2
  return 1
}

# Runs audit() against a fake npm (first on PATH) that behaves as $1 says:
#   fail          every run fails
#   fail-once     the first run fails, the second passes
#   pass          every run passes
# The fake npm fails with 64 when it is called with anything but `audit signatures`.
# Prints audit()'s output; returns its exit code.
with_fake_npm() {
  local mode="$1" dir code
  dir=$(mktemp -d)
  cat > "$dir/npm" <<FAKE
#!/usr/bin/env bash
[ "\$*" = "audit signatures" ] || { echo "fake npm: unexpected arguments: \$*" >&2; exit 64; }
runs=\$(( \$(cat "$dir/runs" 2>/dev/null || echo 0) + 1 ))
echo "\$runs" > "$dir/runs"
case "$mode" in
  fail) echo "npm error code EMISSINGSIGNATUREKEY (fake)" >&2; exit 1 ;;
  fail-once) if [ "\$runs" -eq 1 ]; then echo "npm error code EMISSINGSIGNATUREKEY (fake)" >&2; exit 1; fi ;;
esac
echo "audited 1 package (fake)"
FAKE
  chmod +x "$dir/npm"
  (wait_s=0; PATH="$dir:$PATH"; audit) 2>&1
  code=$?
  rm -r "$dir"
  return "$code"
}

selftest() {
  local ok=0 out
  if out=$(with_fake_npm fail); then
    echo "selftest FAILED: two failed runs passed" >&2; ok=1
  elif [[ "$out" != *"attempt 1: exit 1"* || "$out" != *"attempt 2: exit 1"* ]]; then
    echo "selftest FAILED: both failed runs are not in the log" >&2; ok=1
  else echo "selftest ok: two failed runs fail, both in the log"; fi

  if ! out=$(with_fake_npm fail-once); then
    echo "selftest FAILED: a failed run then a passing run failed" >&2; ok=1
  elif [[ "$out" != *"attempt 1: exit 1"* || "$out" != *"attempt 2: exit 0"* ]]; then
    echo "selftest FAILED: the retry is not in the log" >&2; ok=1
  else echo "selftest ok: a failed run then a passing run passes"; fi

  if ! out=$(with_fake_npm pass); then
    echo "selftest FAILED: a passing run failed" >&2; ok=1
  elif [[ "$out" == *"attempt 2"* ]]; then
    echo "selftest FAILED: a passing run was run twice" >&2; ok=1
  else echo "selftest ok: a passing run passes once"; fi
  return "$ok"
}

if [ "${1:-}" = "--selftest" ]; then selftest; else audit; fi

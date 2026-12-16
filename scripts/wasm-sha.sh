#!/usr/bin/env bash
# Rebuilds the geometry kernel into a temporary directory and compares it with the committed
# convex/kernel/sorry_kernel.wasm. Prints "match" and exits 0 when the rebuilt bytes equal the
# committed file and the committed .sha256 records that file's hash. Otherwise prints
# "mismatch" and exits 1. Build output goes to stderr, so stdout is only the verdict lines.
#
# kernel/build.sh compiles into a new, empty cargo target directory and copies the .wasm from
# that exact directory, so an old artifact left in kernel/target (or wherever CARGO_TARGET_DIR
# points) can never be compared in place of a fresh build.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
committed="$root/convex/kernel/sorry_kernel.wasm"
recorded_file="$root/convex/kernel/sorry_kernel.wasm.sha256"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for f in "$committed" "$recorded_file"; do
  if [ ! -s "$f" ]; then
    echo "scripts/wasm-sha.sh: $f is missing or empty" >&2
    echo "mismatch"
    exit 1
  fi
done

bash "$root/kernel/build.sh" "$tmp" >&2

rebuilt_sha="$(cut -d' ' -f1 "$tmp/sorry_kernel.wasm.sha256")"
committed_sha="$(shasum -a 256 "$committed" | cut -d' ' -f1)"
recorded_sha="$(cut -d' ' -f1 "$recorded_file")"
echo "rebuilt   $rebuilt_sha"
echo "committed $committed_sha"
echo "recorded  $recorded_sha"

if cmp -s "$tmp/sorry_kernel.wasm" "$committed" && [ "$committed_sha" = "$recorded_sha" ]; then
  echo "match"
else
  echo "mismatch"
  exit 1
fi

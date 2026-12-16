#!/usr/bin/env python3
"""Re-read the private Georgia records and record that they match the committed manifests.

Georgia records live outside the repo, so CI cannot see them. Run this locally after every
Georgia bake. For each Georgia slug it re-reads the private records.json, recomputes its sha256
and row count, re-checks every record against the saved GDOT Crash Data Dashboard export and
against known answers, and only then writes data/snapshots/<slug>/verification.json. Any
failed check exits non-zero and writes nothing.

This script is never part of `npm test`. Standard library only.

Usage:
  python3 scripts/data/verify_private.py
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bake_gdot as bg  # noqa: E402
import snapshot_lib as lib  # noqa: E402

GA_SLUGS = bg.GA_SLUGS
RECORD_KEYS = {"sourceKey", "date", "x", "y", "collisionType", "vehicles", "pedBike"}
MANIFEST_KEYS = {
    "source",
    "dataset_ids",
    "query",
    "center_name",
    "radius_m",
    "window_start",
    "window_end",
    "retrieved_at",
    "row_count",
    "flagged_count",
    "missing_coords_count",
    "sha256",
}
# Known answers from a separate count of the same export (2026-12-16): pyproj's WGS84 geodesic
# instead of the bake's Vincenty, its own CSV read and its own time conversion. Windows are UTC
# days, as the records store them.
KNOWN = {
    "ga-chastain-frey": {"row_count": 226, "first": "2021-01-13", "last": "2025-12-20"},
    "ga-frey-skipspann": {"row_count": 98, "first": "2021-02-04", "last": "2025-12-18"},
}


def check_slug(
    slug: str,
    export_by_key: dict[str, list[str]],
    at: dict[str, int],
    missing: int,
    flags: list[dict[str, Any]],
    private: Path,
    capture: dict[str, Any],
) -> tuple[dict[str, Any], list[tuple[str, bool]]]:
    manifest_path = lib.SNAPSHOTS_DIR / slug / "manifest.json"
    manifest_bytes = manifest_path.read_bytes() if manifest_path.is_file() else b""
    if not manifest_bytes:
        lib.fail(f"{slug}: manifest missing: {manifest_path}")
    manifest = lib.parse_json_body(manifest_bytes, f"{slug} manifest")
    records_path = private / slug / "records.json"
    if not records_path.is_file():
        lib.fail(f"{slug}: private records missing: {records_path}")
    data = records_path.read_bytes()
    records = lib.parse_json_body(data, f"{slug} private records")
    if not isinstance(records, list):
        lib.fail(f"{slug}: private records is not a list")

    checks: list[tuple[str, bool]] = []

    def check(name: str, ok: bool) -> None:
        checks.append((name, bool(ok)))

    def same_as_export(r: dict[str, Any]) -> bool:
        cells = export_by_key.get(r.get("sourceKey"))
        if cells is None:
            return False
        when = bg.local_when(cells[at[bg.DATE_COL]], cells[at[bg.TIME_COL]])
        kind = cells[at[bg.TYPE_COL]].strip() or None
        return when is not None and lib.iso_utc(when) == r["date"] and kind == r["collisionType"]

    sha = lib.sha256_bytes(data)
    retrieved = lib.parse_iso_utc(manifest.get("retrieved_at", ""))
    check("manifest has every field", MANIFEST_KEYS <= set(manifest))
    check(
        "retrieval time equals the one saved with the export (not the file clock)",
        manifest.get("retrieved_at") == capture.get("retrieved_at"),
    )
    check("radius is 40 m", manifest.get("radius_m") == 40)
    check("sha256 of the private file equals the manifest", sha == manifest.get("sha256"))
    check("row count equals the manifest", len(records) == manifest.get("row_count"))
    check(
        "every record has exactly the record fields",
        all(isinstance(r, dict) and set(r) == RECORD_KEYS for r in records),
    )
    check("dots only: no record has vehicles", all(r.get("vehicles") == [] for r in records))
    check("no record carries a pedestrian or cyclist flag", all(r.get("pedBike") is None for r in records))
    check(
        "every point within 40 m (local metres)",
        all(math.hypot(r["x"], r["y"]) <= 40.0 for r in records),
    )
    check(
        "no record is dated after retrieval",
        all(lib.parse_iso_utc(r["date"]) <= retrieved for r in records),
    )
    dates = sorted(r["date"] for r in records)
    check(
        "window equals the first and last record dates",
        bool(dates)
        and manifest.get("window_start") == dates[0][:10]
        and manifest.get("window_end") == dates[-1][:10],
    )
    check(
        "every record is a row of the saved export with the same time and collision type",
        all(same_as_export(r) for r in records),
    )
    flagged_keys = {f["sourceKey"] for f in flags}
    check("no flagged row is in the records", not (flagged_keys & {r["sourceKey"] for r in records}))
    check(
        "missing-coordinate count equals the export rows with no latitude and longitude",
        manifest.get("missing_coords_count") == missing,
    )

    known = KNOWN[slug]
    check(f"known answer: {known['row_count']} records", len(records) == known["row_count"])
    check(
        f"known answer: dates {known['first']} to {known['last']}",
        bool(dates) and dates[0][:10] == known["first"] and dates[-1][:10] == known["last"],
    )

    verification = {
        "slug": slug,
        "checked_at": lib.iso_utc(lib.now_utc()),
        "private_file": f"research/data/baked/{slug}/records.json (outside the git repo)",
        "manifest_file_sha256": lib.sha256_bytes(manifest_bytes),
        "sha256": sha,
        "row_count": len(records),
        "window_start": dates[0][:10] if dates else None,
        "window_end": dates[-1][:10] if dates else None,
        "checks": [{"name": n, "pass": ok} for n, ok in checks],
        "all_pass": all(ok for _, ok in checks),
    }
    return verification, checks


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--export", type=Path, default=lib.DEFAULT_GDOT_EXPORT)
    ap.add_argument("--private-dir", type=Path, default=lib.PRIVATE_BAKED_DIR)
    args = ap.parse_args(argv)

    if not args.export.is_file():
        lib.fail(f"export file not found: {args.export}")
    raw = args.export.read_bytes()
    header, rows = bg.read_export(raw)
    capture_file = bg.capture_path(args.export)
    capture = lib.read_json_file(capture_file, "GDOT export capture record")
    if not isinstance(capture, dict) or capture.get("file_sha256") != lib.sha256_bytes(raw):
        lib.fail(f"the capture record {capture_file} does not match the export's sha256")
    at = {name: i for i, name in enumerate(header)}
    export_by_key: dict[str, list[str]] = {}
    for cells in rows:
        export_by_key.setdefault(bg.row_key(cells), cells)
    missing = sum(1 for i, cells in enumerate(rows) if bg.position(cells, at, i) is None)
    flags = lib.read_json_file(args.private_dir / "gdot-flags.json", "GDOT flags list")
    if not isinstance(flags, list):
        lib.fail("GDOT flags list is not a list")

    outputs: list[tuple[Path, bytes]] = []
    failed = False
    for slug in GA_SLUGS:
        verification, checks = check_slug(
            slug, export_by_key, at, missing, flags, args.private_dir, capture
        )
        for name, ok in checks:
            print(f"{slug}: {'PASS' if ok else 'FAIL'} {name}")
        if not verification["all_pass"]:
            failed = True
        outputs.append(
            (lib.SNAPSHOTS_DIR / slug / "verification.json", lib.pretty_bytes(verification))
        )
    if failed:
        print("verification FAILED; nothing written", file=sys.stderr)
        return 1
    lib.write_all_atomic(outputs)
    for path, _ in outputs:
        print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    lib.run_main(main)

#!/usr/bin/env python3
"""Re-read the private Georgia records and record that they match the committed manifests.

Georgia records live outside the repo until GDOT answers about reuse terms, so CI cannot see
them. Run this locally after every Georgia bake. For each Georgia slug it re-reads the private
records.json, recomputes its sha256 and row count, re-checks every record and the known
answers against the saved box file, and only then writes
data/snapshots/<slug>/verification.json. Any failed check exits non-zero and writes nothing.

This script is never part of `npm test`. Standard library only.

Usage:
  python3 scripts/data/verify_private.py
"""

from __future__ import annotations

import argparse
import datetime as dt
import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import snapshot_lib as lib  # noqa: E402

GA_SLUGS = ["ga-chastain-frey", "ga-frey-skipspann"]
RECORD_KEYS = {"sourceKey", "date", "x", "y", "collisionType", "vehicles", "pedBike"}
FORBIDDEN = {"PEDESTRIAN", "FIRST_HARMFUL_EVENT"}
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
# Known answers from the research notes (data-geo.md, sections 5 and 1c). The research counted
# with the GDOT server's own distance query; the bake uses WGS84 geodesic distance.
KNOWN = {
    "ga-chastain-frey": {"row_count": 113, "first": "2023-12-18", "last": "2026-11-17"},
    # The known row's own values (time, collision type, vehicle and injury counts) are a
    # Georgia record's details, so they live beside the private records, never in the repo.
    "ga-frey-skipspann": {"row_count": 45, "row_file": "known-row.json"},
}


def check_slug(
    slug: str,
    box_by_key: dict[str, dict[str, Any]],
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

    sha = lib.sha256_bytes(data)
    retrieved = lib.parse_iso_utc(manifest.get("retrieved_at", ""))
    check("manifest has every field", MANIFEST_KEYS <= set(manifest))
    check(
        "retrieval time equals the one saved with the box (not the file clock)",
        manifest.get("retrieved_at") == capture.get("retrieved_at"),
    )
    check("radius is 40 m", manifest.get("radius_m") == 40)
    check("sha256 of the private file equals the manifest", sha == manifest.get("sha256"))
    check("row count equals the manifest", len(records) == manifest.get("row_count"))
    check(
        "every record has exactly the record fields",
        all(isinstance(r, dict) and set(r) == RECORD_KEYS for r in records),
    )
    check(
        "no record carries PEDESTRIAN or FIRST_HARMFUL_EVENT",
        all(not (FORBIDDEN & set(r)) for r in records),
    )
    check("dots only: no record has vehicles", all(r.get("vehicles") == [] for r in records))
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
        "every record exists in the saved box file with the same date",
        all(
            r["sourceKey"] in box_by_key
            and lib.iso_utc(
                dt.datetime.fromtimestamp(
                    box_by_key[r["sourceKey"]]["ACCIDENT_DATE"] / 1000, dt.timezone.utc
                )
            )
            == r["date"]
            for r in records
        ),
    )
    flagged_keys = {f["sourceKey"] for f in flags}
    check("no flagged row is in the records", not (flagged_keys & {r["sourceKey"] for r in records}))
    no_position = sum(1 for b in box_by_key.values() if b.get("X") is None and b.get("Y") is None)
    check(
        "missing-coordinate count equals the box rows with no X and Y",
        manifest.get("missing_coords_count") == no_position,
    )

    known = KNOWN[slug]
    check(f"known answer: {known['row_count']} records", len(records) == known["row_count"])
    if "first" in known:
        check(
            f"known answer: dates {known['first']} to {known['last']}",
            bool(dates) and dates[0][:10] == known["first"] and dates[-1][:10] == known["last"],
        )
    if "row_file" in known:
        row_path = private / slug / known["row_file"]
        if not row_path.is_file():
            lib.fail(f"{slug}: private known-answer row missing: {row_path}")
        want = lib.read_json_file(row_path, f"{slug} known-answer row")
        hits = [
            r
            for r in records
            if r["date"] == want["date"]
            and r["collisionType"] == want["type"]
            and box_by_key.get(r["sourceKey"], {}).get("VEHICLES") == want["vehicles"]
            and box_by_key.get(r["sourceKey"], {}).get("INJURIES") == want["injuries"]
        ]
        # The check name stays generic: the public verification file must not repeat the row.
        check("known answer: the private known row appears exactly once", len(hits) == 1)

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
    ap.add_argument("--box", type=Path, default=lib.DEFAULT_GDOT_BOX)
    ap.add_argument("--private-dir", type=Path, default=lib.PRIVATE_BAKED_DIR)
    args = ap.parse_args(argv)

    if not args.box.is_file():
        lib.fail(f"box file not found: {args.box}")
    box_bytes = args.box.read_bytes()
    box = lib.parse_json_body(box_bytes, "GDOT box file")
    if not isinstance(box, list) or not all(isinstance(r, dict) for r in box):
        lib.fail("box file must be a JSON list of objects")
    capture_file = args.box.with_name(f"{args.box.stem}.capture.json")
    capture = lib.read_json_file(capture_file, "GDOT box capture record")
    if not isinstance(capture, dict) or capture.get("box_sha256") != lib.sha256_bytes(box_bytes):
        lib.fail(f"the capture record {capture_file} does not match the box file's sha256")
    box_by_key = {str(r.get("ACCIDENT_ID")): r for r in box}
    flags = lib.read_json_file(args.private_dir / "gdot-flags.json", "GDOT flags list")
    if not isinstance(flags, list):
        lib.fail("GDOT flags list is not a list")

    outputs: list[tuple[Path, bytes]] = []
    failed = False
    for slug in GA_SLUGS:
        verification, checks = check_slug(slug, box_by_key, flags, args.private_dir, capture)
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

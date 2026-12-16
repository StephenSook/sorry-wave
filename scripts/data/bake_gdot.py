#!/usr/bin/env python3
"""Bake the Georgia (GDOT) crash snapshots from the saved box file. Standard library only.

GDOT rows do NOT enter the git repo until GDOT answers about reuse terms. This script writes:
- <private-dir>/<slug>/records.json  (outside the repo; dots only, no vehicles, no arrows)
- <private-dir>/gdot-flags.json      (every future-dated or unusable row in the box, excluded)
- <manifest-dir>/<slug>/manifest.json (committed: source, query, window, count, sha256)
- <box stem>.capture.json beside the box (outside the repo; first bake only): the time the box
  was pulled and the box's sha256, so the time never comes from the file's modified time

The GDOT fields PEDESTRIAN and FIRST_HARMFUL_EVENT are never written to any output.

Usage:
  python3 scripts/data/bake_gdot.py                       # both Georgia corners, default paths
  python3 scripts/data/bake_gdot.py --box F --private-dir P --manifest-dir M --slug S
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import snapshot_lib as lib  # noqa: E402

GA_SLUGS = ["ga-chastain-frey", "ga-frey-skipspann"]
LAYER = "GeoPI/GEOPI_APP/MapServer/3"
LAYER_URL = f"https://enterprisegis.dot.ga.gov/hosting/rest/services/{LAYER}"
def box_query(n_rows: int) -> str:
    return (
        f"{LAYER_URL}/query with geometry=-84.60,34.02,-84.56,34.05, "
        "geometryType=esriGeometryEnvelope, inSR=4326, spatialRel=esriSpatialRelIntersects, "
        "where=1=1, outFields=ACCIDENT_ID,ACCIDENT_DATE,PEDESTRIAN,COLLISION_TYPE,"
        "LOCATION_OF_IMPACT,INJURIES,FATALITIES,VEHICLES,X,Y, orderByFields=OBJECTID, "
        f"paged 2000 rows at a time ({n_rows} rows in the saved box file). "
        "Then kept locally: WGS84 geodesic distance to the centre at most 40 m, and a crash "
        "date no later than the retrieval time. Only ACCIDENT_ID, ACCIDENT_DATE, "
        "COLLISION_TYPE, X and Y reach the records."
    )
REQUIRED = ("ACCIDENT_ID", "ACCIDENT_DATE", "COLLISION_TYPE", "X", "Y")
MAX_MS = 253402300799000  # 9999-12-31T23:59:59Z


def validate_box(rows: Any) -> list[dict[str, Any]]:
    if not isinstance(rows, list) or not rows:
        lib.fail("box file must be a non-empty JSON list")
    seen: set[int] = set()
    for i, row in enumerate(rows):
        if not isinstance(row, dict):
            lib.fail(f"box row {i} is not an object")
        for key in REQUIRED:
            if key not in row:
                lib.fail(f"box row {i} lacks {key}")
        if not isinstance(row["ACCIDENT_ID"], int) or isinstance(row["ACCIDENT_ID"], bool):
            lib.fail(f"box row {i} has a non-integer ACCIDENT_ID")
        if not isinstance(row["ACCIDENT_DATE"], int) or isinstance(row["ACCIDENT_DATE"], bool):
            lib.fail(f"box row {i} has a non-integer ACCIDENT_DATE")
        # Both X and Y null is a missing position: counted in the manifest, never placed.
        # Anything else must be a finite longitude and latitude in range.
        for key, limit in (("X", 180.0), ("Y", 90.0)):
            value = row[key]
            if value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                lib.fail(f"box row {i} has a non-numeric {key}")
            if not math.isfinite(value) or abs(value) > limit:
                lib.fail(f"box row {i} has a {key} that is not finite or out of range")
        if (row["X"] is None) != (row["Y"] is None):
            lib.fail(f"box row {i} has only one of X and Y")
        if row["COLLISION_TYPE"] is not None and not isinstance(row["COLLISION_TYPE"], str):
            lib.fail(f"box row {i} has a non-text COLLISION_TYPE")
        if row["ACCIDENT_ID"] in seen:
            lib.fail(f"box row {i} repeats ACCIDENT_ID {row['ACCIDENT_ID']}")
        seen.add(row["ACCIDENT_ID"])
    return rows


CAPTURE_NOTE = (
    "Written by bake_gdot.py from --retrieved-at the first time this box was baked. Later "
    "bakes, recount.py and verify_private.py read the retrieval time from here, never from "
    "the box file's modified time, which a copy or a touch can change."
)


def capture_path(box: Path) -> Path:
    """The box's capture record: <box stem>.capture.json in the box's own folder."""
    return box.with_name(f"{box.stem}.capture.json")


def resolve_retrieved(
    box: Path, box_bytes: bytes, n_rows: int, given: str | None
) -> tuple[dt.datetime, bytes | None]:
    """The time the box was pulled, and a new capture record to write (None to keep the old).

    The time comes from the capture record saved with the box. The first bake of a box has no
    record, so it needs --retrieved-at and writes one. A box whose bytes differ from the record
    is a new pull: it needs --retrieved-at too, and its record is replaced.
    """
    path = capture_path(box)
    box_sha = lib.sha256_bytes(box_bytes)
    stated = lib.parse_iso_utc(given) if given else None
    if path.is_file():
        cap = lib.read_json_file(path, "GDOT box capture record")
        if not isinstance(cap, dict) or not all(
            isinstance(cap.get(k), str) for k in ("retrieved_at", "box_sha256")
        ):
            lib.fail(f"box capture record {path} lacks retrieved_at or box_sha256")
        saved = lib.parse_iso_utc(cap["retrieved_at"])
        if cap["box_sha256"] == box_sha:
            if stated is not None and stated != saved:
                lib.fail(
                    f"--retrieved-at {given} disagrees with the retrieval time saved for "
                    f"this box ({cap['retrieved_at']}, in {path})"
                )
            return saved, None
        if stated is None:
            lib.fail(
                f"the box file changed since its retrieval time was saved in {path}; "
                "give --retrieved-at for the new pull"
            )
    elif stated is None:
        lib.fail(f"no saved retrieval time for this box ({path}); give --retrieved-at")
    assert stated is not None
    record = {
        "retrieved_at": lib.iso_utc(stated),
        "box_sha256": box_sha,
        "row_count": n_rows,
        "note": CAPTURE_NOTE,
    }
    return stated, lib.pretty_bytes(record)


def flag_reason(row: dict[str, Any], retrieved_ms: int) -> str | None:
    ms = row["ACCIDENT_DATE"]
    if ms > MAX_MS or ms < 0:
        return "date outside the calendar range"
    if ms > retrieved_ms:
        return "dated after the snapshot was retrieved"
    if row["X"] is None or row["Y"] is None:
        return "no coordinates"
    return None


def raw_date_text(ms: int) -> str:
    if 0 <= ms <= MAX_MS:
        return lib.iso_utc(dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc))
    return f"epoch ms {ms}"


def bake_corner(
    slug: str, rows: list[dict[str, Any]], retrieved: dt.datetime
) -> tuple[list[dict[str, Any]], int, dict[str, Any]]:
    lat0, lon0 = lib.CORNERS[slug]["fixed_center"]
    retrieved_ms = int(retrieved.timestamp() * 1000)
    records: list[dict[str, Any]] = []
    flagged = 0
    sens: dict[int, int] = {40: 0, 60: 0}
    for row in rows:
        reason = flag_reason(row, retrieved_ms)
        if row["X"] is None or row["Y"] is None:
            continue
        dist = lib.geodesic_m(lat0, lon0, row["Y"], row["X"])
        if dist > 60.0:
            continue
        if reason is not None:
            if dist <= lib.RADIUS_M:
                flagged += 1
            continue
        for r in sens:
            if dist <= r:
                sens[r] += 1
        if dist > lib.RADIUS_M:
            continue
        x, y = lib.local_xy(lat0, lon0, row["Y"], row["X"])
        when = dt.datetime.fromtimestamp(row["ACCIDENT_DATE"] / 1000, dt.timezone.utc)
        records.append(
            {
                "sourceKey": str(row["ACCIDENT_ID"]),
                "date": lib.iso_utc(when),
                "x": round(x, 2),
                "y": round(y, 2),
                "collisionType": row["COLLISION_TYPE"],
                "vehicles": [],
                "pedBike": None,
            }
        )
    records.sort(key=lambda r: (r["date"], r["sourceKey"]))
    stats = {"sensitivity": sens}
    return records, flagged, stats


def manifest_for(
    slug: str,
    records: list[dict[str, Any]],
    flagged: int,
    retrieved: dt.datetime,
    sha: str,
    n_box: int,
    missing: int,
) -> dict[str, Any]:
    if not records:
        lib.fail(f"{slug}: no records within 40 m; refusing to write an empty snapshot")
    return {
        "source": "Georgia Department of Transportation (GDOT), GeoPI crashes layer 3",
        "dataset_ids": [LAYER],
        "query": box_query(n_box),
        "center_name": lib.CORNERS[slug]["center_name"],
        "radius_m": int(lib.RADIUS_M),
        "window_start": records[0]["date"][:10],
        "window_end": records[-1]["date"][:10],
        "retrieved_at": lib.iso_utc(retrieved),
        "row_count": len(records),
        "flagged_count": flagged,
        "missing_coords_count": missing,
        "sha256": sha,
        "records_in_repo": False,
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--box", type=Path, default=lib.DEFAULT_GDOT_BOX)
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument("--private-dir", type=Path, default=lib.PRIVATE_BAKED_DIR)
    ap.add_argument("--manifest-dir", type=Path, default=lib.SNAPSHOTS_DIR)
    ap.add_argument(
        "--retrieved-at",
        help=(
            "ISO UTC time the box was pulled. Needed on the first bake of a box; it is then "
            "saved in <box stem>.capture.json and read from there"
        ),
    )
    args = ap.parse_args(argv)

    slugs = args.slug or GA_SLUGS
    for slug in slugs:
        if slug not in GA_SLUGS:
            lib.fail(f"{slug!r} is not a Georgia slug")
    if not args.box.is_file():
        lib.fail(f"box file not found: {args.box}")
    if args.private_dir.resolve().is_relative_to(lib.REPO_ROOT.resolve()):
        lib.fail("refusing to write Georgia records inside the git repo")
    if capture_path(args.box).resolve().is_relative_to(lib.REPO_ROOT.resolve()):
        lib.fail("refusing to keep a Georgia box or its capture record inside the git repo")
    box_bytes = args.box.read_bytes()
    rows = validate_box(lib.parse_json_body(box_bytes, "GDOT box file"))
    retrieved, capture = resolve_retrieved(args.box, box_bytes, len(rows), args.retrieved_at)

    retrieved_ms = int(retrieved.timestamp() * 1000)
    flags = []
    for row in rows:
        reason = flag_reason(row, retrieved_ms)
        if reason is not None:
            flags.append(
                {
                    "sourceKey": str(row["ACCIDENT_ID"]),
                    "rawDate": raw_date_text(row["ACCIDENT_DATE"]),
                    "reason": reason,
                }
            )
    flags.sort(key=lambda f: f["sourceKey"])
    missing = sum(1 for row in rows if row["X"] is None and row["Y"] is None)
    print(
        f"box rows {len(rows)}, retrieved {lib.iso_utc(retrieved)}, flagged box-wide "
        f"{len(flags)}, rows with no coordinates {missing}"
    )

    outputs: list[tuple[Path, bytes]] = []
    manifests: list[tuple[Path, bytes]] = []
    for slug in slugs:
        records, flagged, stats = bake_corner(slug, rows, retrieved)
        payload = lib.records_bytes(records)
        sha = lib.sha256_bytes(payload)
        manifest = manifest_for(slug, records, flagged, retrieved, sha, len(rows), missing)
        types = collections.Counter(r["collisionType"] for r in records)
        print(
            f"{slug}: {len(records)} records within 40 m "
            f"({manifest['window_start']} to {manifest['window_end']}), flagged {flagged}, "
            f"sha256 {sha}"
        )
        print(f"  sensitivity (not shipped): 60 m count {stats['sensitivity'][60]}")
        print(f"  collision types: {dict(types.most_common())}")
        outputs.append((args.private_dir / slug / "records.json", payload))
        manifests.append((args.manifest_dir / slug / "manifest.json", lib.pretty_bytes(manifest)))
    outputs.append((args.private_dir / "gdot-flags.json", lib.pretty_bytes(flags)))
    if capture is not None:
        outputs.append((capture_path(args.box), capture))
    lib.write_all_atomic(outputs + manifests)
    for path, _ in outputs + manifests:
        print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    lib.run_main(main)

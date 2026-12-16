#!/usr/bin/env python3
"""Bake the Georgia (GDOT) crash snapshots from a GDOT Crash Data Dashboard export.

Standard library only.

The source is GDOT's public Crash Data Dashboard (https://gdot.aashtowaresafety.net/
crash-data-dashboard), the portal GDOT's Crash Reporting Unit pointed us to on 2026-12-16 in
place of the GeoPI map layer. The export is the dashboard's Raw Data tab ("Collisions Dataset")
downloaded with the county filter set to Cobb and the date filter removed.

The rows stay out of the git repo. This script writes:
- <private-dir>/<slug>/records.json  (outside the repo; dots only, no vehicles, no arrows)
- <private-dir>/gdot-flags.json      (every row in the export that cannot be used, and why)
- <manifest-dir>/<slug>/manifest.json (committed: source, query, window, count, sha256)
- <export stem>.capture.json beside the export (outside the repo; first bake only): the time the
  export was downloaded and its sha256, so the time never comes from the file's modified time

Only Date, Time, Latitude, Longitude and Manner of Collision reach the records. Injury, driver,
agency and every other column stay in the private export.

The export has no crash ID, so each row's key is a hash of all its cells (see row_key). Two
rows with every cell equal cannot be told apart; a pair like that inside a corner's radius
stops the bake, because it could be one crash listed twice or two crashes.

Usage:
  python3 scripts/data/bake_gdot.py --retrieved-at 2026-12-16T16:17:00Z   # first bake
  python3 scripts/data/bake_gdot.py                                       # later bakes
  python3 scripts/data/bake_gdot.py --export F --private-dir P --manifest-dir M --slug S
"""

from __future__ import annotations

import argparse
import collections
import csv
import datetime as dt
import hashlib
import io
import math
import re
import sys
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))

import snapshot_lib as lib  # noqa: E402

GA_SLUGS = ["ga-chastain-frey", "ga-frey-skipspann"]
DASHBOARD_URL = "https://gdot.aashtowaresafety.net/crash-data-dashboard#/"
DATASET = "GDOT Crash Data Dashboard, Collisions Dataset (Raw Data tab)"
LOCAL_TZ = ZoneInfo("America/New_York")
DATE_COL, TIME_COL = "Date", "Time"
LAT_COL, LON_COL = "Latitude", "Longitude"
TYPE_COL = "Manner of Collision (Crash Level)"
REQUIRED = (DATE_COL, TIME_COL, LAT_COL, LON_COL, TYPE_COL)
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
TIME_RE = re.compile(r"\d{2}:\d{2}:\d{2}")


def export_query(n_rows: int) -> str:
    return (
        f"{DASHBOARD_URL} Raw Data tab, filter County (Geolocated for use in Dashboards) = "
        "Cobb, default date filter removed, Download (the Collisions Dataset as CSV, "
        f"{n_rows} rows in the saved export). Then kept locally: WGS84 geodesic distance to the "
        "centre at most 40 m, a time of day present, and a crash time no later than the "
        "retrieval time. Date and Time are Georgia local time, converted to UTC. Only Date, "
        "Time, Latitude, Longitude and Manner of Collision (Crash Level) reach the records."
    )


def row_key(cells: list[str]) -> str:
    """The row's key: "gdd-" and the first 20 hex digits of a SHA-256 over every cell.

    Each cell, in file column order and exactly as written, is hashed as its UTF-8 bytes
    preceded by their length as a 4-byte big-endian number. A length prefix, never a joining
    character, so ("ab", "c") and ("a", "bc") give different keys.
    """
    h = hashlib.sha256()
    for cell in cells:
        data = cell.encode("utf-8")
        h.update(len(data).to_bytes(4, "big"))
        h.update(data)
    return "gdd-" + h.hexdigest()[:20]


def local_when(date_text: str, time_text: str) -> dt.datetime | None:
    """A row's Georgia local date and time as a UTC moment.

    None when the time of day is blank or not HH:MM:SS. A date that is not YYYY-MM-DD is
    refused: every row in the export has one, so a bad date means a bad file.
    """
    if not DATE_RE.fullmatch(date_text):
        lib.fail("an export row has a Date that is not YYYY-MM-DD")
    if not TIME_RE.fullmatch(time_text.strip()):
        return None
    try:
        local = dt.datetime.strptime(f"{date_text} {time_text.strip()}", "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None
    return local.replace(tzinfo=LOCAL_TZ).astimezone(dt.timezone.utc)


def read_export(raw: bytes) -> tuple[list[str], list[list[str]]]:
    """The export's header (each name stripped) and its rows. Refuses anything malformed."""
    head = raw.lstrip()[:1]
    if not head:
        lib.fail("the export is empty")
    if head == b"<":
        lib.fail("the export is HTML, not CSV")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        lib.fail("the export is not UTF-8")
    reader = csv.reader(io.StringIO(text, newline=""))
    try:
        header = [name.strip() for name in next(reader)]
    except StopIteration:
        lib.fail("the export has no header row")
    if len(set(header)) != len(header):
        lib.fail("the export repeats a column name")
    for name in REQUIRED:
        if name not in header:
            lib.fail(f"the export lacks the column {name!r}")
    rows = []
    for i, cells in enumerate(reader):
        if len(cells) != len(header):
            lib.fail(f"export row {i} has {len(cells)} cells, not {len(header)}")
        rows.append(cells)
    if not rows:
        lib.fail("the export has no rows")
    return header, rows


def position(cells: list[str], at: dict[str, int], i: int) -> tuple[float, float] | None:
    """(lat, lon), or None when both are blank. Anything else malformed is refused.

    The message names the row number and field, never the value, so a Georgia position never
    reaches the terminal.
    """
    lat_text, lon_text = cells[at[LAT_COL]].strip(), cells[at[LON_COL]].strip()
    if not lat_text and not lon_text:
        return None
    out = []
    for name, text, limit in ((LAT_COL, lat_text, 90.0), (LON_COL, lon_text, 180.0)):
        try:
            value = float(text)
        except ValueError:
            lib.fail(f"export row {i}: {name} is not a number")
        if not math.isfinite(value) or abs(value) > limit:
            lib.fail(f"export row {i}: {name} is not finite or out of range")
        out.append(value)
    return out[0], out[1]


def flag_reason(cells: list[str], at: dict[str, int], retrieved: dt.datetime) -> str | None:
    when = local_when(cells[at[DATE_COL]], cells[at[TIME_COL]])
    if when is None:
        return "no time of day"
    if when > retrieved:
        return "dated after the export was retrieved"
    return None


def file_flags(
    header: list[str], rows: list[list[str]], retrieved: dt.datetime
) -> list[dict[str, str]]:
    """Every row in the export that cannot be used, by key and reason. Private: never committed."""
    at = {name: i for i, name in enumerate(header)}
    counts = collections.Counter(row_key(cells) for cells in rows)
    flags = []
    copied: set[str] = set()
    for cells in rows:
        key = row_key(cells)
        if counts[key] > 1:
            if key not in copied:
                copied.add(key)
                flags.append({"sourceKey": key, "reason": "exact copy of another row"})
            continue
        reason = flag_reason(cells, at, retrieved)
        if reason is not None:
            flags.append({"sourceKey": key, "reason": reason})
    flags.sort(key=lambda f: (f["reason"], f["sourceKey"]))
    return flags


def bake_corner(
    slug: str, header: list[str], rows: list[list[str]], retrieved: dt.datetime
) -> tuple[list[dict[str, Any]], int]:
    """The corner's records within 40 m, and how many rows within 40 m were flagged."""
    lat0, lon0 = lib.CORNERS[slug]["fixed_center"]
    at = {name: i for i, name in enumerate(header)}
    records: list[dict[str, Any]] = []
    inside: set[str] = set()
    flagged = 0
    for i, cells in enumerate(rows):
        where = position(cells, at, i)
        if where is None:
            continue
        if lib.geodesic_m(lat0, lon0, where[0], where[1]) > lib.RADIUS_M:
            continue
        key = row_key(cells)
        if key in inside:
            lib.fail(
                f"{slug}: two rows inside the radius have every cell equal; they cannot be "
                "counted as one crash or as two without a crash ID"
            )
        inside.add(key)
        if flag_reason(cells, at, retrieved) is not None:
            flagged += 1
            continue
        when = local_when(cells[at[DATE_COL]], cells[at[TIME_COL]])
        assert when is not None
        x, y = lib.local_xy(lat0, lon0, where[0], where[1])
        kind = cells[at[TYPE_COL]].strip()
        records.append(
            {
                "sourceKey": key,
                "date": lib.iso_utc(when),
                "x": round(x, 2),
                "y": round(y, 2),
                "collisionType": kind or None,
                "vehicles": [],
                "pedBike": None,
            }
        )
    records.sort(key=lambda r: (r["date"], r["sourceKey"]))
    return records, flagged


CAPTURE_NOTE = (
    "Written by bake_gdot.py from --retrieved-at the first time this export was baked. Later "
    "bakes, recount.py and verify_private.py read the retrieval time from here, never from the "
    "export file's modified time, which a copy or a touch can change."
)


def capture_path(export: Path) -> Path:
    """The export's capture record: <export stem>.capture.json in the export's own folder."""
    return export.with_name(f"{export.stem}.capture.json")


def resolve_retrieved(
    export: Path, raw: bytes, n_rows: int, given: str | None
) -> tuple[dt.datetime, bytes | None]:
    """The time the export was downloaded, and a new capture record to write (None to keep)."""
    path = capture_path(export)
    sha = lib.sha256_bytes(raw)
    stated = lib.parse_iso_utc(given) if given else None
    if path.is_file():
        cap = lib.read_json_file(path, "GDOT export capture record")
        if not isinstance(cap, dict) or not all(
            isinstance(cap.get(k), str) for k in ("retrieved_at", "file_sha256")
        ):
            lib.fail(f"export capture record {path} lacks retrieved_at or file_sha256")
        saved = lib.parse_iso_utc(cap["retrieved_at"])
        if cap["file_sha256"] == sha:
            if stated is not None and stated != saved:
                lib.fail(
                    f"--retrieved-at {given} disagrees with the retrieval time saved for this "
                    f"export ({cap['retrieved_at']}, in {path})"
                )
            return saved, None
        if stated is None:
            lib.fail(
                f"the export changed since its retrieval time was saved in {path}; give "
                "--retrieved-at for the new download"
            )
    elif stated is None:
        lib.fail(f"no saved retrieval time for this export ({path}); give --retrieved-at")
    assert stated is not None
    record = {
        "retrieved_at": lib.iso_utc(stated),
        "file_sha256": sha,
        "row_count": n_rows,
        "note": CAPTURE_NOTE,
    }
    return stated, lib.pretty_bytes(record)


def manifest_for(
    slug: str,
    records: list[dict[str, Any]],
    flagged: int,
    retrieved: dt.datetime,
    sha: str,
    n_rows: int,
    missing: int,
) -> dict[str, Any]:
    if not records:
        lib.fail(f"{slug}: no records within 40 m; refusing to write an empty snapshot")
    return {
        "source": "Georgia Department of Transportation (GDOT), Crash Data Dashboard",
        "dataset_ids": [DATASET],
        "query": export_query(n_rows),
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
    ap.add_argument("--export", type=Path, default=lib.DEFAULT_GDOT_EXPORT)
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument("--private-dir", type=Path, default=lib.PRIVATE_BAKED_DIR)
    ap.add_argument("--manifest-dir", type=Path, default=lib.SNAPSHOTS_DIR)
    ap.add_argument(
        "--retrieved-at",
        help=(
            "ISO UTC time the export was downloaded. Needed on the first bake of an export; it "
            "is then saved in <export stem>.capture.json and read from there"
        ),
    )
    args = ap.parse_args(argv)

    slugs = args.slug or GA_SLUGS
    for slug in slugs:
        if slug not in GA_SLUGS:
            lib.fail(f"{slug!r} is not a Georgia slug")
    if not args.export.is_file():
        lib.fail(f"export file not found: {args.export}")
    repo = lib.REPO_ROOT.resolve()
    if args.private_dir.resolve().is_relative_to(repo):
        lib.fail("refusing to write Georgia records inside the git repo")
    if capture_path(args.export).resolve().is_relative_to(repo):
        lib.fail("refusing to keep a Georgia export or its capture record inside the git repo")
    raw = args.export.read_bytes()
    header, rows = read_export(raw)
    retrieved, capture = resolve_retrieved(args.export, raw, len(rows), args.retrieved_at)

    at = {name: i for i, name in enumerate(header)}
    missing = sum(1 for i, cells in enumerate(rows) if position(cells, at, i) is None)
    flags = file_flags(header, rows, retrieved)
    print(
        f"export rows {len(rows)}, retrieved {lib.iso_utc(retrieved)}, flagged file-wide "
        f"{len(flags)}, rows with no coordinates {missing}"
    )

    outputs: list[tuple[Path, bytes]] = []
    manifests: list[tuple[Path, bytes]] = []
    for slug in slugs:
        records, flagged = bake_corner(slug, header, rows, retrieved)
        payload = lib.records_bytes(records)
        sha = lib.sha256_bytes(payload)
        manifest = manifest_for(slug, records, flagged, retrieved, sha, len(rows), missing)
        types = collections.Counter(r["collisionType"] for r in records)
        print(
            f"{slug}: {len(records)} records within 40 m "
            f"({manifest['window_start']} to {manifest['window_end']}), flagged {flagged}, "
            f"sha256 {sha}"
        )
        print(f"  collision types: {dict(types.most_common())}")
        outputs.append((args.private_dir / slug / "records.json", payload))
        manifests.append((args.manifest_dir / slug / "manifest.json", lib.pretty_bytes(manifest)))
    outputs.append((args.private_dir / "gdot-flags.json", lib.pretty_bytes(flags)))
    if capture is not None:
        outputs.append((capture_path(args.export), capture))
    lib.write_all_atomic(outputs + manifests)
    for path, _ in outputs + manifests:
        print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    lib.run_main(main)

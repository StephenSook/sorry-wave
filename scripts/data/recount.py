#!/usr/bin/env python3
"""Recount every snapshot from its raw pull, independently of the bake scripts.

This script shares no code with the bakes. It measures distance a different way (straight-line
distance between WGS84 earth-centred coordinates, which equals the surface distance to well
under a millimetre at 40 m), parses dates on its own, and never reads a manifest's count. It
then compares its numbers with each manifest and records file.

Output, one line per slug:  slug count window sha256
A mismatch or a missing input is reported on stderr and the exit code is 1.

Usage:
  python3 scripts/data/recount.py --all
  python3 scripts/data/recount.py --slug nyc-atlantic-flatbush --slug chi-halsted-roosevelt
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
PROJECT = REPO.parent.parent if REPO.parent.name == "wt" else REPO.parent
PRIVATE = Path(os.environ.get("SORRY_WAVE_PRIVATE_DIR", PROJECT / "research" / "data"))
RADIUS = 40.0
SLUGS = ["ga-chastain-frey", "ga-frey-skipspann", "nyc-atlantic-flatbush", "chi-halsted-roosevelt"]
UTC = dt.timezone.utc


def ecef(lat: float, lon: float) -> tuple[float, float, float]:
    a = 6378137.0
    e2 = 6.69437999014e-3
    p, lam = math.radians(lat), math.radians(lon)
    n = a / math.sqrt(1 - e2 * math.sin(p) ** 2)
    return (
        n * math.cos(p) * math.cos(lam),
        n * math.cos(p) * math.sin(lam),
        n * (1 - e2) * math.sin(p),
    )


def dist(c: tuple[float, float, float], lat: float, lon: float) -> float:
    q = ecef(lat, lon)
    return math.sqrt(sum((c[i] - q[i]) ** 2 for i in range(3)))


def load(path: Path) -> object:
    with open(path, "rb") as fh:
        raw = fh.read()
    if raw.lstrip()[:1] in (b"", b"<"):
        raise ValueError(f"{path} is empty or HTML")
    return json.loads(raw)


def utc_text(moment: dt.datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def position(lat_raw: object, lon_raw: object, what: str) -> tuple[float, float] | None:
    """None when both values are absent; raises ValueError for anything malformed.

    The error names the field but never the value, so a Georgia row's position never reaches
    the terminal.
    """

    def absent(v: object) -> bool:
        return v is None or (isinstance(v, str) and v.strip() == "")

    if absent(lat_raw) and absent(lon_raw):
        return None
    out: list[float] = []
    for name, value, limit in (("latitude", lat_raw, 90.0), ("longitude", lon_raw, 180.0)):
        if isinstance(value, bool) or not isinstance(value, (str, int, float)):
            raise ValueError(f"{what}: {name} is not a number")
        try:
            number = float(value)
        except ValueError:
            raise ValueError(f"{what}: {name} is not a number") from None
        if not math.isfinite(number) or abs(number) > limit:
            raise ValueError(f"{what}: {name} is not finite or out of range")
        out.append(number)
    return out[0], out[1]


def ga_cutoff(box: Path) -> dt.datetime:
    """The time the box was pulled, from the capture record saved beside it.

    Never the file's modified time: a copy or a touch moves that.
    """
    with open(box, "rb") as fh:
        box_sha = hashlib.sha256(fh.read()).hexdigest()
    record = load(box.with_name(box.stem + ".capture.json"))
    if not isinstance(record, dict) or record.get("box_sha256") != box_sha:
        raise ValueError("the box capture record does not match the box file's sha256")
    return dt.datetime.strptime(record["retrieved_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def ga_rows(box: Path, center: tuple[float, float, float]) -> tuple[list[str], dt.datetime, int]:
    rows = load(box)
    cutoff = ga_cutoff(box)
    dates = []
    missing = 0
    for i, r in enumerate(rows):
        ms = r.get("ACCIDENT_DATE")
        where = position(r.get("Y"), r.get("X"), f"box row {i}")
        if where is None:
            missing += 1
            continue
        if not isinstance(ms, int):
            continue
        if ms > cutoff.timestamp() * 1000:
            continue
        if dist(center, *where) <= RADIUS:
            dates.append(utc_text(dt.datetime.fromtimestamp(ms / 1000, UTC)))
    return dates, cutoff, missing


def socrata_rows(
    slug: str, center: tuple[float, float, float], raw_dir: Path
) -> tuple[list[str], dt.datetime, int]:
    raw = raw_dir / slug
    rows = load(raw / "crashes.json")
    capture = load(raw / "capture.json")
    cutoff = dt.datetime.strptime(capture["retrieved_at"], "%Y-%m-%dT%H:%M:%SZ").replace(
        tzinfo=UTC
    )
    if slug.startswith("nyc-"):
        tz, key = ZoneInfo("America/New_York"), "collision_id"
    else:
        tz, key = ZoneInfo("America/Chicago"), "crash_record_id"
    seen = set()
    dates = []
    missing = 0
    for r in rows:
        where = position(r.get("latitude"), r.get("longitude"), f"crash {r.get(key)}")
        if where is None:
            missing += 1
            continue
        lat, lon = where
        if slug.startswith("nyc-"):
            hh, mm = r["crash_time"].strip().split(":")[:2]
            local = dt.datetime.fromisoformat(r["crash_date"][:10]).replace(
                hour=int(hh), minute=int(mm), tzinfo=tz
            )
        else:
            local = dt.datetime.fromisoformat(r["crash_date"][:19]).replace(tzinfo=tz)
        if local > cutoff:
            continue
        if dist(center, lat, lon) <= RADIUS and r[key] not in seen:
            seen.add(r[key])
            dates.append(utc_text(local))
    return dates, cutoff, missing


def recount(slug: str, args: argparse.Namespace) -> tuple[str, list[str]]:
    problems: list[str] = []
    corner = load(REPO / "data" / "corners" / f"{slug}.json")
    center = ecef(corner["center"]["lat"], corner["center"]["lon"])
    if slug.startswith("ga-"):
        dates, cutoff, missing = ga_rows(args.box, center)
        records_path = args.private_dir / slug / "records.json"
    else:
        dates, cutoff, missing = socrata_rows(slug, center, args.raw_dir)
        records_path = args.snapshots_dir / slug / "records.json"
    dates.sort()
    window = f"{dates[0][:10]}..{dates[-1][:10]}" if dates else "none"
    with open(records_path, "rb") as fh:
        payload = fh.read()
    sha = hashlib.sha256(payload).hexdigest()
    manifest = load(args.snapshots_dir / slug / "manifest.json")
    records = json.loads(payload)
    if utc_text(cutoff) != manifest["retrieved_at"]:
        problems.append(
            f"raw capture says retrieved {utc_text(cutoff)} but manifest says "
            f"{manifest['retrieved_at']}"
        )
    if len(dates) != manifest["row_count"]:
        problems.append(f"recount {len(dates)} but manifest row_count {manifest['row_count']}")
    if len(dates) != len(records):
        problems.append(f"recount {len(dates)} but records file holds {len(records)}")
    if dates and window != f"{manifest['window_start']}..{manifest['window_end']}":
        problems.append(f"window {window} but manifest says {manifest['window_start']}..")
    if sha != manifest["sha256"]:
        problems.append("records file sha256 differs from the manifest")
    if sorted(r["date"] for r in records) != dates:
        problems.append("record dates differ from the recount")
    if missing != manifest.get("missing_coords_count"):
        problems.append(
            f"recount found {missing} rows with no coordinates but manifest says "
            f"{manifest.get('missing_coords_count')}"
        )
    return f"{slug} {len(dates)} {window} {sha} missing={missing}", problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument("--box", type=Path, default=PRIVATE / "scratch-2026-12-15/thatcorner/ksu_box.json")
    ap.add_argument("--private-dir", type=Path, default=PRIVATE / "baked")
    ap.add_argument("--raw-dir", type=Path, default=REPO / "data" / "raw")
    ap.add_argument("--snapshots-dir", type=Path, default=REPO / "data" / "snapshots")
    args = ap.parse_args()
    slugs = SLUGS if args.all else args.slug
    if not slugs or any(s not in SLUGS for s in slugs):
        print(f"name --all or one of {SLUGS}", file=sys.stderr)
        return 2
    bad = False
    for slug in slugs:
        try:
            line, problems = recount(slug, args)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print(f"{slug}: cannot recount: {exc.__class__.__name__}: {exc}", file=sys.stderr)
            bad = True
            continue
        print(line)
        for p in problems:
            print(f"{slug}: MISMATCH {p}", file=sys.stderr)
            bad = True
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

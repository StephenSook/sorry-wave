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


def ga_rows(box: Path, center: tuple[float, float, float]) -> tuple[list[str], dt.datetime]:
    rows = load(box)
    cutoff = dt.datetime.fromtimestamp(int(box.stat().st_mtime), UTC)
    dates = []
    for r in rows:
        ms, lat, lon = r.get("ACCIDENT_DATE"), r.get("Y"), r.get("X")
        if not isinstance(ms, int) or lat is None or lon is None:
            continue
        if ms > cutoff.timestamp() * 1000:
            continue
        if dist(center, lat, lon) <= RADIUS:
            dates.append(utc_text(dt.datetime.fromtimestamp(ms / 1000, UTC)))
    return dates, cutoff


def socrata_rows(slug: str, center: tuple[float, float, float]) -> list[str]:
    raw = REPO / "data" / "raw" / slug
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
    for r in rows:
        try:
            lat, lon = float(r["latitude"]), float(r["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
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
    return dates


def recount(slug: str, box: Path, private_dir: Path) -> tuple[str, list[str]]:
    problems: list[str] = []
    corner = load(REPO / "data" / "corners" / f"{slug}.json")
    center = ecef(corner["center"]["lat"], corner["center"]["lon"])
    if slug.startswith("ga-"):
        dates, _ = ga_rows(box, center)
        records_path = private_dir / slug / "records.json"
    else:
        dates = socrata_rows(slug, center)
        records_path = REPO / "data" / "snapshots" / slug / "records.json"
    dates.sort()
    window = f"{dates[0][:10]}..{dates[-1][:10]}" if dates else "none"
    with open(records_path, "rb") as fh:
        payload = fh.read()
    sha = hashlib.sha256(payload).hexdigest()
    manifest = load(REPO / "data" / "snapshots" / slug / "manifest.json")
    records = json.loads(payload)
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
    return f"{slug} {len(dates)} {window} {sha}", problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument("--box", type=Path, default=PRIVATE / "scratch-2026-12-15/thatcorner/ksu_box.json")
    ap.add_argument("--private-dir", type=Path, default=PRIVATE / "baked")
    args = ap.parse_args()
    slugs = SLUGS if args.all else args.slug
    if not slugs or any(s not in SLUGS for s in slugs):
        print(f"name --all or one of {SLUGS}", file=sys.stderr)
        return 2
    bad = False
    for slug in slugs:
        try:
            line, problems = recount(slug, args.box, args.private_dir)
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

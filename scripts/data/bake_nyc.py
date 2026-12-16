#!/usr/bin/env python3
"""Bake the Atlantic Ave x Flatbush Ave (Brooklyn) snapshot from NYC Open Data. Stdlib only.

Crashes h9gi-nx95 joined to vehicles bm4k-52h4 on collision_id (32-character text key, always
quoted). Full history, 40 m, WGS84 geodesic distance from the OSM-derived centre.

Usage:
  python3 scripts/data/bake_nyc.py             # pull live (paced 9 s a request), then build
  python3 scripts/data/bake_nyc.py --from-raw  # rebuild from data/raw/nyc-atlantic-flatbush
"""

from __future__ import annotations

import collections
import datetime as dt
import sys
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))

import arrow_bake  # noqa: E402
import snapshot_lib as lib  # noqa: E402

HEADINGS = {
    "North": 0.0,
    "Northeast": 45.0,
    "East": 90.0,
    "Southeast": 135.0,
    "South": 180.0,
    "Southwest": 225.0,
    "West": 270.0,
    "Northwest": 315.0,
}

# pre_crash text -> (maneuver, on red). Anything not listed maps to OTHER, and the bake prints
# those values so the table can be reviewed.
PRE_CRASH = {
    "Going Straight Ahead": ("STRAIGHT", False),
    "Making Left Turn": ("LEFT", False),
    "Making Left Turn on Red": ("LEFT", True),
    "Making Right Turn": ("RIGHT", False),
    "Making Right Turn on Red": ("RIGHT", True),
    "Making U Turn": ("U_TURN", False),
    "Stopped in Traffic": ("STOPPED", False),
    "Slowing or Stopping": ("STOPPED", False),
    "Changing Lanes": ("LANE_CHANGE", False),
    "Merging": ("LANE_CHANGE", False),
    "Backing": ("BACKING", False),
    "Parked": ("PARKED", False),
}

def parse_crash(row: dict[str, Any], tz: ZoneInfo) -> arrow_bake.Crash | None:
    try:
        lat = float(row["latitude"])
        lon = float(row["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    day = str(row.get("crash_date", ""))[:10]
    clock = str(row.get("crash_time", "")).strip()
    try:
        hour, minute = (int(p) for p in clock.split(":")[:2])
        local = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=hour, minute=minute, tzinfo=tz)
    except ValueError:
        lib.fail(f"NYC crash {row.get('collision_id')} has an unreadable date or time")
    hurt = sum(
        int(row.get(k) or 0)
        for k in (
            "number_of_pedestrians_injured",
            "number_of_pedestrians_killed",
            "number_of_cyclist_injured",
            "number_of_cyclist_killed",
        )
    )
    return arrow_bake.Crash(
        key=row["collision_id"],
        when=local.astimezone(dt.timezone.utc),
        lat=lat,
        lon=lon,
        collision_type=None,
        ped_bike=hurt > 0,
    )


def parse_unit(row: dict[str, Any]) -> arrow_bake.Unit:
    maneuver, on_red = PRE_CRASH.get(str(row.get("pre_crash", "")), ("OTHER", False))
    return arrow_bake.Unit(
        heading=HEADINGS.get(str(row.get("travel_direction", ""))),
        maneuver=maneuver,
        on_red=on_red,
    )


def ped_bike(crash: arrow_bake.Crash, units: list[dict[str, Any]]) -> bool:
    """NYC pedBike: a walker or cyclist was hurt or killed, from the crash row's four injury
    and death counts only. A bicycle in the vehicle table with no one hurt does not set it;
    NYC files walkers only when they are hurt, so an involvement flag would cover bicycles
    but not walkers."""
    return crash.ped_bike


def unmapped(rows: list[dict[str, Any]]) -> dict[str, int]:
    count = collections.Counter(
        str(r.get("pre_crash", "<blank>")) for r in rows if r.get("pre_crash") not in PRE_CRASH
    )
    return dict(count.most_common())


ADAPTER = arrow_bake.Adapter(
    slug="nyc-atlantic-flatbush",
    source="NYC Open Data: Motor Vehicle Collisions, Crashes and Vehicles (NYPD)",
    dataset_ids=("h9gi-nx95", "bm4k-52h4"),
    crash_base="https://data.cityofnewyork.us/resource/h9gi-nx95.json",
    veh_base="https://data.cityofnewyork.us/resource/bm4k-52h4.json",
    crash_meta="https://data.cityofnewyork.us/api/views/h9gi-nx95.json",
    veh_meta="https://data.cityofnewyork.us/api/views/bm4k-52h4.json",
    key="collision_id",
    veh_id="unique_id",
    crash_select=(
        "collision_id",
        "crash_date",
        "crash_time",
        "latitude",
        "longitude",
        "number_of_pedestrians_injured",
        "number_of_pedestrians_killed",
        "number_of_cyclist_injured",
        "number_of_cyclist_killed",
    ),
    veh_select=("collision_id", "unique_id", "vehicle_type", "travel_direction", "pre_crash"),
    veh_order="collision_id,unique_id",
    id_chunk=100,
    tz="America/New_York",
    parse_crash=parse_crash,
    parse_unit=parse_unit,
    ped_bike=ped_bike,
    unmapped=unmapped,
)


if __name__ == "__main__":
    lib.run_main(lambda argv: arrow_bake.main(ADAPTER, argv))

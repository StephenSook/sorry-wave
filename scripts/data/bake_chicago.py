#!/usr/bin/env python3
"""Bake the Halsted St x Roosevelt Rd (Chicago) snapshot from the City of Chicago Data Portal.

Crashes 85ca-t3if joined to vehicles (crash units) 68nd-jvt3 on crash_record_id (text key,
always quoted). Full history, 40 m, WGS84 geodesic distance from the OSM-derived centre.
A pedestrian unit is not a vehicle, so it sets pedBike and is left out of vehicles. A bicycle
unit stays a vehicle (as in NYC's vehicle table) and also sets pedBike. Standard library only.

Usage:
  python3 scripts/data/bake_chicago.py             # pull live (paced 9 s a request), then build
  python3 scripts/data/bake_chicago.py --from-raw  # rebuild from data/raw/chi-halsted-roosevelt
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
    "N": 0.0,
    "NE": 45.0,
    "E": 90.0,
    "SE": 135.0,
    "S": 180.0,
    "SW": 225.0,
    "W": 270.0,
    "NW": 315.0,
}

# maneuver text -> (maneuver, on red). "TURNING ON RED" does not say which side, so it stays
# OTHER with onRed set. Anything not listed maps to OTHER and the bake prints it for review.
MANEUVER = {
    "STRAIGHT AHEAD": ("STRAIGHT", False),
    "TURNING LEFT": ("LEFT", False),
    "TURNING RIGHT": ("RIGHT", False),
    "TURNING ON RED": ("OTHER", True),
    "U-TURN": ("U_TURN", False),
    "SLOW/STOP IN TRAFFIC": ("STOPPED", False),
    "SLOW/STOP - LEFT TURN": ("LEFT", False),
    "SLOW/STOP - RIGHT TURN": ("RIGHT", False),
    "SLOW/STOP - LOAD/UNLOAD": ("STOPPED", False),
    "CHANGING LANES": ("LANE_CHANGE", False),
    "MERGING": ("LANE_CHANGE", False),
    "BACKING": ("BACKING", False),
    "PARKED": ("PARKED", False),
    "PARKED IN TRAFFIC LANE": ("PARKED", False),
}

PED_BIKE_UNITS = {"PEDESTRIAN", "BICYCLE", "NON-MOTOR VEHICLE"}
PED_BIKE_CRASH_TYPES = {"PEDESTRIAN", "PEDALCYCLIST"}


def parse_crash(row: dict[str, Any], tz: ZoneInfo) -> arrow_bake.Crash | None:
    try:
        lat = float(row["latitude"])
        lon = float(row["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    text = str(row.get("crash_date", ""))[:19]
    try:
        local = dt.datetime.strptime(text, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=tz)
    except ValueError:
        lib.fail(f"Chicago crash {row.get('crash_record_id')} has an unreadable date")
    first = row.get("first_crash_type")
    return arrow_bake.Crash(
        key=row["crash_record_id"],
        when=local.astimezone(dt.timezone.utc),
        lat=lat,
        lon=lon,
        collision_type=first if isinstance(first, str) else None,
        ped_bike=first in PED_BIKE_CRASH_TYPES,
    )


def parse_unit(row: dict[str, Any]) -> arrow_bake.Unit | None:
    if str(row.get("unit_type", "")).upper() == "PEDESTRIAN":
        return None
    maneuver, on_red = MANEUVER.get(str(row.get("maneuver", "")).upper(), ("OTHER", False))
    return arrow_bake.Unit(
        heading=HEADINGS.get(str(row.get("travel_direction", "")).upper()),
        maneuver=maneuver,
        on_red=on_red,
    )


def ped_bike(crash: arrow_bake.Crash, units: list[dict[str, Any]]) -> bool:
    """Chicago pedBike: a walker or cyclist was involved, from the first crash type or any
    unit's type (Chicago files every unit, hurt or not)."""
    return crash.ped_bike or any(
        str(u.get("unit_type", "")).upper() in PED_BIKE_UNITS for u in units
    )


def unmapped(rows: list[dict[str, Any]]) -> dict[str, int]:
    count = collections.Counter(
        str(r.get("maneuver", "<blank>"))
        for r in rows
        if str(r.get("unit_type", "")).upper() != "PEDESTRIAN"
        and str(r.get("maneuver", "")).upper() not in MANEUVER
    )
    return dict(count.most_common())


ADAPTER = arrow_bake.Adapter(
    slug="chi-halsted-roosevelt",
    source="City of Chicago Data Portal: Traffic Crashes, Crashes and Vehicles",
    dataset_ids=("85ca-t3if", "68nd-jvt3"),
    crash_base="https://data.cityofchicago.org/resource/85ca-t3if.json",
    veh_base="https://data.cityofchicago.org/resource/68nd-jvt3.json",
    crash_meta="https://data.cityofchicago.org/api/views/85ca-t3if.json",
    veh_meta="https://data.cityofchicago.org/api/views/68nd-jvt3.json",
    key="crash_record_id",
    veh_id="crash_unit_id",
    crash_select=("crash_record_id", "crash_date", "latitude", "longitude", "first_crash_type"),
    veh_select=(
        "crash_unit_id",
        "crash_record_id",
        "unit_no",
        "unit_type",
        "travel_direction",
        "maneuver",
    ),
    veh_order="crash_record_id,unit_no",
    id_chunk=40,
    tz="America/Chicago",
    parse_crash=parse_crash,
    parse_unit=parse_unit,
    ped_bike=ped_bike,
    unmapped=unmapped,
)


if __name__ == "__main__":
    lib.run_main(lambda argv: arrow_bake.main(ADAPTER, argv))

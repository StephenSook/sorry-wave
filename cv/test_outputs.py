import json
from pathlib import Path

from PIL import Image

from clip import LOCK, ROOT
from pet import severity, wilson
from run import FROZEN, summary_row
from takes import SCENES


def test_summary_matches_every_locked_take():
    out = ROOT / "out"
    rows = json.loads((out / "summary.json").read_text())
    clips = json.loads(LOCK.read_text())
    assert {Path(clip["member"]).name for clip in clips.values()} == {
        f"Drone_{i}_{kind}_fall.MP4" for i in (1, 2, 3) for kind in ("no", "with")
    }
    assert sorted(row["take"] for row in rows) == sorted(clips)
    assert {p.stem for p in out.glob("scenario*.json")} == set(clips)
    for row in rows:
        name = row["take"]
        report = json.loads((out / f"{name}.json").read_text())
        assert report["clip"] == clips[name]
        assert row == summary_row(name, report)
        assert report["frozen_commit"] == FROZEN
        assert [report["crop_xyxy"], report["crossing_xy"]] == json.loads(
            json.dumps(SCENES[name])
        )
        assert (out / f"{name}-setup.png").stat().st_size < 300_000
        if "status" in report:
            assert report["status"] == "no marked crossing in view"
            assert not report["crossing_xy"]
            continue
        events = report["interactions"]
        assert all(e["label"] == severity(e["pet_seconds"]) for e in events)
        assert all(e["reason"] for e in report["excluded"])
        gaps = [abs(event["pet_seconds"]) for event in events]
        k = sum(gap < 2 for gap in gaps)
        n = len(events)
        assert row["pairs"] == report["under_2s"]["total"] == n
        assert row["excluded"] == len(report["excluded"])
        assert row["shortest_abs_pet_s"] == min(gaps, default=None)
        assert row["near_misses"] == sum(1 <= gap < 2 for gap in gaps)
        assert row["critical"] == sum(gap < 1 for gap in gaps)
        assert row["critical"] + row["near_misses"] == report["under_2s"]["count"] == k
        assert report["under_2s"]["share"] == (k / n if n else None)
        interval = list(wilson(k, n)) if n else None
        assert row["wilson_95"] == report["under_2s"]["wilson_95"] == interval
        assert row["wall_seconds"] == report["wall_seconds"] > 0
        still = out / f"{name}-conflict.webp"
        assert still.exists() == bool(k)
        if k:
            closest = min(events, key=lambda e: abs(e["pet_seconds"]))
            assert report["still_frames"]["conflict"] == max(
                closest["pedestrian_entry_frame"], closest["vehicle_entry_frame"]
            )
            assert still.stat().st_size < 300_000
            assert Image.open(still).format == "WEBP"

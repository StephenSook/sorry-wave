import json

import numpy as np
from PIL import Image

from clip import ROOT
from run import FROZEN, summary_row
from takes import setup


def test_setup_is_small_and_marks_crossing(tmp_path):
    path = tmp_path / "setup.png"
    setup(
        path,
        np.zeros((720, 1280, 3), dtype=np.uint8),
        (0, 0, 256, 256),
        [(80, 80), (160, 80), (160, 100), (80, 100)],
    )
    image = Image.open(path).convert("RGB")
    assert image.size[0] == 640
    assert image.getpixel((40, 40)) != image.getpixel((60, 45))
    assert path.stat().st_size < 300_000


def test_no_pairs_has_no_minimum_or_interval():
    row = summary_row(
        "empty",
        {
            "interactions": [],
            "excluded": [],
            "wall_seconds": 5,
            "under_2s": {"wilson_95": None},
        },
    )
    assert row["pairs"] == 0
    assert row["shortest_abs_pet_s"] is row["wilson_95"] is None


def test_conflict_uses_second_entry_and_local_crop(tmp_path, monkeypatch):
    import run
    from run import conflict

    event = {
        "pedestrian_entry_tick": 1,
        "pedestrian_exit_tick": 2,
        "vehicle_entry_tick": 3,
        "vehicle_exit_tick": 4,
        "person_id": 1,
        "car_id": 2,
        "cell": (54, 25),
        "pet_seconds": 0.1,
        "label": "critical",
    }
    report = {
        "interactions": [event],
        "crop_xyxy": (952, 372, 1208, 628),
        "cell_px": 20,
    }
    monkeypatch.setattr(
        run,
        "video",
        lambda path: (
            (i * 6, i / 10, np.zeros((720, 1280, 3), np.uint8)) for i in range(5)
        ),
    )
    observations = [{"frame": i * 6, "seconds": i / 10, "boxes": []} for i in range(5)]
    path = tmp_path / "conflict.webp"
    assert conflict(path, None, report, observations) == {"conflict": 18}
    assert Image.open(path).format == "WEBP"
    assert path.stat().st_size < 300_000


def test_baseline_preserves_original_time_and_refuses_changed_pairs(
    tmp_path, monkeypatch
):
    import pytest

    import run

    monkeypatch.setattr(run, "OUT", tmp_path)
    monkeypatch.setattr(run, "DATA", tmp_path)
    original = json.loads((ROOT / "out/scenario1_drone.json").read_text())
    path = tmp_path / "scenario1_drone.json"
    original.pop("wall_seconds", None)
    original.pop("frozen_commit", None)
    run.dump(path, original)
    trial = {**original, "wall_seconds": 123, "frozen_commit": FROZEN}
    assert run.publish(run.BASE, trial, [], tmp_path)["wall_seconds"] == 332.85
    before = path.read_bytes()
    trial["interactions"] = []
    with pytest.raises(ValueError, match="Baseline differs"):
        run.publish(run.BASE, trial, [], tmp_path)
    assert path.read_bytes() == before
    assert (tmp_path / "scenario1_drone-rerun.json").is_file()

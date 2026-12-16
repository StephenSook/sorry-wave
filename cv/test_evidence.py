import pytest

from evidence import moments, write_evidence


def test_stills_follow_selected_interaction():
    gap = dict(
        pet_seconds=-0.5,
        pedestrian_entry_tick=15,
        vehicle_entry_tick=6,
        pedestrian_exit_tick=17,
        vehicle_exit_tick=10,
    )
    assert moments(gap) == {"raw": 9, "tracked": 9, "conflict": 15}


def test_no_events_preserve_previous_evidence(tmp_path):
    previous = tmp_path / "scenario1_drone.json"
    previous.write_text("old")
    with pytest.raises(ValueError, match="CANNOT VERIFY"):
        write_evidence(tmp_path, None, {"interactions": []}, [])
    assert previous.read_text() == "old"

import numpy as np
import pytest
import supervision as sv

from pipeline import Crossing, samples, summarize


def test_schedule_uses_source_timestamps():
    # First frame on or after each tenth, even when frame rate is not divisible by ten.
    selected = samples((i / 25, i) for i in range(11))
    assert [value for _, value in selected] == [0, 3, 5, 8, 10]
    with pytest.raises(ValueError, match="missing"):
        list(samples([(0, 0), (0.04, 1), (0.25, 2)]))


def test_zone_and_cell_use_box_centers():
    zone = Crossing([(0, 0), (199, 0), (199, 199), (0, 199)], 50)
    boxes = sv.Detections(xyxy=np.array([[40, 10, 70, 70], [195, 5, 255, 15]], float))
    assert zone.cells(boxes) == [(1, 0), None]


def test_summary_distinguishes_ids_and_maps_source_frames():
    a, b, c = (0, 0), (1, 0), (2, 0)
    tracks = {
        "person": {0: dict(enumerate([None, a, b, None]))},
        "car": {0: dict(enumerate([None, c, c, c, b, None]))},
    }
    report = summarize(tracks, [0, 3, 5, 8, 10, 13])
    assert report["track_counts"] == {"person": 1, "car": 1}
    assert report["under_2s"]["count"] == 1
    (event,) = report["interactions"]
    assert event["pet_seconds"] == 0.1
    assert event["pedestrian_exit_frame"] == 8
    assert event["vehicle_entry_frame"] == 10
    assert event["label"] == "critical"


def test_empty_sample_does_not_claim_a_rate():
    report = summarize({"person": {}, "car": {}}, [])
    assert report["interactions"] == []
    assert report["under_2s"]["share"] is None
    assert report["under_2s"]["wilson_95"] is None


def test_real_tracker_does_not_turn_a_missed_frame_into_a_cell(monkeypatch):
    import pipeline

    class Detector:
        labels = {"person": 0, "car": 2}

        def detect(self, index):
            if index == 3:
                return sv.Detections.empty()
            return sv.Detections(
                xyxy=np.array([[30, 20, 80, 99], [35, 15, 90, 95]], dtype=float),
                class_id=np.array([0, 2]),
                confidence=np.array([0.99, 0.98]),
            )

    monkeypatch.setattr(
        pipeline, "video", lambda path: ((i, i / 10, i) for i in range(6))
    )
    crossing = Crossing([(0, 0), (199, 0), (199, 199), (0, 199)], 50)
    tracks, observations = pipeline.trace(None, Detector(), crossing)
    for group in tracks.values():
        (track,) = group.values()
        assert track[2] == track[4] == (1, 1)
        assert 3 not in track
    assert observations[3]["boxes"] == []


def test_pedestrian_uses_feet():
    zone = Crossing([(0, 60), (100, 60), (100, 100), (0, 100)], 20)
    boxes = sv.Detections(xyxy=np.array([[40, 10, 70, 70]], float))
    assert zone.cells(boxes, "person") == [(2, 3)]


def test_separate_passes_are_not_paired():
    tracks = {
        "person": {1: {0: None, 1: (1, 0), 2: None}},
        "car": {2: {4: None, 5: (1, 0), 6: None}},
    }
    assert not summarize(tracks, list(range(7)))["interactions"]


def test_review_preserves_flagged_pair_but_omits_it_from_rate():
    tracks = {
        "person": {1: {0: None, 1: (1, 0), 2: None}},
        "car": {2: {2: None, 3: (1, 0), 4: None}},
    }
    report = summarize(tracks, [0, 6, 12, 18, 24], rejected={(6, (1, 0)): "rider"})
    assert report["excluded"][0]["reason"] == "rider"
    assert report["excluded"][0]["pet_seconds"] == 0.1
    assert report["under_2s"]["total"] == 0

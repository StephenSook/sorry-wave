import pytest

from pet import interaction, severity, wilson


# Each list item is the cell at the next 10 Hz sample, starting at tick 0.
A, B, C, D = (0, 0), (1, 0), (2, 0), (1, 1)


def track(*cells):
    return dict(enumerate(cells))


def test_pedestrian_first():
    hit = interaction(track(A, B, B, C), track(D, D, D, D, D, B, D))
    assert hit.cell == B
    assert (hit.pedestrian_exit, hit.vehicle_entry) == (3, 5)
    assert hit.pet == 0.2


def test_vehicle_first():
    hit = interaction(track(A, A, A, A, A, A, B, C), track(D, B, D))
    assert (hit.vehicle_exit, hit.pedestrian_entry) == (2, 6)
    assert hit.pet == -0.4


def test_no_shared_cell():
    assert interaction(track(A, B, C), track(D, D, D)) is None


def test_overlap_or_unseen_exit_is_not_a_gap():
    assert interaction(track(A, B, C), track(D, B, B, D)) is None
    assert interaction({0: A, 1: B, 3: C}, track(D, D, D, D, B, D)) is None


def test_revisits_select_one_smallest_absolute_gap():
    hit = interaction(track(A, B, A, A, A, B, C), track(D, D, D, B, D, D, D))
    assert hit.pet == 0.1
    assert hit.pedestrian_entry == 1


def test_thresholds_are_strict_and_use_magnitude():
    assert severity(-0.9) == "critical"
    assert severity(1.0) == "near miss"
    assert severity(-1.9) == "near miss"
    assert severity(2.0) == "other"


def test_wilson_endpoints():
    assert wilson(0, 10)[0] == 0
    assert wilson(10, 10)[1] == 1


def test_wilson_known_value():
    # One success in one trial, z = 1.96. Lower = 1 / (1 + 3.8416).
    assert wilson(1, 1) == pytest.approx((0.20654329, 1.0))


@pytest.mark.parametrize("k,n", [(0, 0), (-1, 1), (2, 1)])
def test_wilson_bad_counts(k, n):
    with pytest.raises(ValueError):
        wilson(k, n)

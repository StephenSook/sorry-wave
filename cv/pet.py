"""Signed gaps between complete cell visits on a 10 Hz timeline."""

from dataclasses import dataclass
from math import sqrt

FPS = 10
Cell = tuple[int, int]
Track = dict[
    int, Cell | None
]  # None is observed outside the crossing. Missing tick = unknown.


@dataclass(frozen=True)
class Interaction:
    cell: Cell
    pedestrian_entry: int
    pedestrian_exit: int
    vehicle_entry: int
    vehicle_exit: int
    pet: float


def visits(track: Track) -> dict[Cell, list[tuple[int, int]]]:
    """Use half-open intervals. Require observed transitions on both sides."""
    result = {}
    entry = None
    for tick in sorted(track):
        cell = track[tick]
        if tick - 1 not in track:
            entry = None
        elif cell != track[tick - 1]:
            if entry is not None:
                result.setdefault(track[tick - 1], []).append((entry, tick))
            entry = tick if cell is not None else None
    return result


def interaction(pedestrian: Track, vehicle: Track) -> Interaction | None:
    """One minimum absolute gap per track pair, earliest second entry breaks ties."""
    people, vehicles = visits(pedestrian), visits(vehicle)
    gaps = []
    for cell in people.keys() & vehicles.keys():
        for p_in, p_out in people[cell]:
            for v_in, v_out in vehicles[cell]:
                # Schachner et al. (2024), arXiv:2402.02533, Eqs. (1)-(2).
                if p_out <= v_in:
                    ticks = v_in - p_out
                elif v_out <= p_in:
                    ticks = v_out - p_in
                else:
                    continue  # Simultaneous occupancy has no observed clearance.
                gaps.append(Interaction(cell, p_in, p_out, v_in, v_out, ticks / FPS))
    return min(
        gaps,
        key=lambda g: (abs(g.pet), max(g.pedestrian_entry, g.vehicle_entry), g.cell),
        default=None,
    )


def severity(pet: float) -> str:
    # Archer (2000), Tang and Kuwahara (2011), as summarized by Kondyli,
    # Schrock and Tousif, ROSA P dot/72547, PDF p. 16. Labels are ours.
    if abs(pet) < 1:
        return "critical"
    if abs(pet) < 2:
        return "near miss"
    return "other"


def wilson(k: int, n: int) -> tuple[float, float]:
    """Two-sided 95% Wilson score interval with z rounded to 1.96."""
    if n <= 0 or not 0 <= k <= n:
        raise ValueError("Expected 0 <= k <= n and n > 0")
    z = 1.96
    center = k + z**2 / 2
    half = z * sqrt(k * (1 - k / n) + z**2 / 4)
    denom = n + z**2
    return (
        0.0 if k == 0 else (center - half) / denom,
        1.0 if k == n else (center + half) / denom,
    )

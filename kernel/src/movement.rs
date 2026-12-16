//! Turn classes, turn snapping and movement keys.
//!
//! A movement goes in on its approach leg (`from`) and out on its exit leg (`to`). The
//! travel heading coming in is `bearing(from) + 180`. The exit heading is `bearing(to)`.
//! Every angle here is in integer tenths of a degree (see [`crate::legs`]), so the class
//! boundaries are exact.
//!
//! # Classes
//!
//! `off_straight(i, j)` is how far exit `j` is from straight ahead when coming in on `i`:
//! `|turn_delta|`, in [0, 1800] tenths. A leg's STRAIGHTEST exit is the other leg with the
//! smallest `off_straight`, when that minimum is unique and at most 450 (45.0 degrees);
//! with an exact tie, or nothing within 450, the leg has no straightest exit.
//!
//! `classify_turn(i, j)`:
//! 1. `i == j`: U_TURN.
//! 2. STRAIGHT when `i` and `j` are each other's straightest exit (a mutual pair), or when
//!    `j` is exactly opposite `i` (`off_straight == 0`), so duplicate bearings cannot break
//!    the symmetry.
//! 3. Otherwise by side: `d = wrap_diff(bearing(j) - bearing(i))`. `d > 0` (j clockwise
//!    from i, within 180) is LEFT, `d < 0` is RIGHT.
//! 4. `d == 0`, two different legs on the same bearing: U_TURN (back the way you came).
//!    This is the only way a different leg is a U_TURN.
//!
//! STRAIGHT is symmetric, LEFT and RIGHT swap when the legs swap ([`mirror`]), and with
//! distinct bearings each leg has at most one STRAIGHT partner. This is what makes skewed
//! corners work: legs 118, 295, 149, 334 used to put two exits in the 45 degree straight
//! band and one in the 135 degree U_TURN band, leaving no LEFT or RIGHT at all.
//!
//! # Snapping
//!
//! `snap_movement(from, turn)` is the inverse. U_TURN exits on `from`. STRAIGHT exits on
//! `from`'s straight partner (the lowest index if duplicates give two). LEFT and RIGHT exit
//! on the leg of that class nearest `heading - 90` or `heading + 90` (ties go to the lowest
//! index). Each returns -1 when there is no such leg, and snap then classify round-trips by
//! construction.

use crate::legs::{HALF_TURN_TENTHS, TENTHS_PER_TURN, ang_diff, wrap_diff};

pub const STRAIGHT: u32 = 0;
pub const LEFT: u32 = 1;
pub const RIGHT: u32 = 2;
pub const U_TURN: u32 = 3;
/// Returned by [`classify_turn`] when a leg index is out of range.
pub const TURN_INVALID: u32 = 255;
/// Returned by [`movement_key`] for a leg or turn that cannot form a key.
pub const KEY_INVALID: u32 = u32::MAX;

/// Largest `off_straight` a straight pair can have, in tenths (45.0 degrees).
const STRAIGHT_MAX_TENTHS: i32 = 450;
/// A quarter turn, in tenths.
const QUARTER_TURN_TENTHS: i32 = 900;

fn index(legs: &[i32], i: i32) -> Option<usize> {
    if i < 0 || i as usize >= legs.len() { None } else { Some(i as usize) }
}

/// Signed turn angle, in tenths, from approach leg bearing `b_from` to exit leg bearing
/// `b_to` (both tenths in [0, 3600)). Positive is clockwise (to the right).
///
/// Written so that swapping the two legs negates it exactly (see `wrap_diff`):
/// `e = wrap_diff(b_to - b_from)`, then `delta = e - 1800` when `e > 0`, else `e + 1800`.
pub fn turn_delta(b_from: i32, b_to: i32) -> i32 {
    let e = wrap_diff(b_to - b_from);
    if e > 0 { e - HALF_TURN_TENTHS } else { e + HALF_TURN_TENTHS }
}

/// How far exit bearing `b_to` is from straight ahead when coming in on `b_from`, in
/// [0, 1800] tenths. The same in both directions.
fn off_straight(b_from: i32, b_to: i32) -> i32 {
    turn_delta(b_from, b_to).abs()
}

/// Leg `i`'s straightest exit: the unique other leg with the smallest `off_straight`, if
/// that is at most 450 tenths. None on an exact tie or when nothing is that close.
fn straightest(legs: &[i32], i: usize) -> Option<usize> {
    let mut best = None;
    let mut best_off = i32::MAX;
    let mut tied = false;
    for (k, &b) in legs.iter().enumerate() {
        if k == i {
            continue;
        }
        let off = off_straight(legs[i], b);
        if off < best_off {
            best = Some(k);
            best_off = off;
            tied = false;
        } else if off == best_off {
            tied = true;
        }
    }
    if tied || best_off > STRAIGHT_MAX_TENTHS { None } else { best }
}

fn is_straight(legs: &[i32], i: usize, j: usize) -> bool {
    off_straight(legs[i], legs[j]) == 0
        || (straightest(legs, i) == Some(j) && straightest(legs, j) == Some(i))
}

/// Class of the turn from leg `from` to leg `to` (see the module doc): STRAIGHT, LEFT,
/// RIGHT or U_TURN, or TURN_INVALID when either index is out of range. `legs` are bearings
/// in tenths.
pub fn classify_turn(legs: &[i32], from: i32, to: i32) -> u32 {
    let (Some(i), Some(j)) = (index(legs, from), index(legs, to)) else {
        return TURN_INVALID;
    };
    if i == j {
        return U_TURN;
    }
    if is_straight(legs, i, j) {
        return STRAIGHT;
    }
    let d = wrap_diff(legs[j] - legs[i]);
    if d > 0 {
        LEFT
    } else if d < 0 {
        RIGHT
    } else {
        U_TURN
    }
}

/// Exit leg for a turn made from approach leg `from` (see the module doc), or -1 when the
/// corner has no such exit or the input is out of range. `legs` are bearings in tenths.
///
/// Round trip: whenever this returns `to >= 0`, `classify_turn(from, to) == turn`.
pub fn snap_movement(legs: &[i32], from: i32, turn: u32) -> i32 {
    let Some(i) = index(legs, from) else {
        return -1;
    };
    let offset = match turn {
        U_TURN => return from,
        STRAIGHT => 0,
        RIGHT => QUARTER_TURN_TENTHS,
        LEFT => -QUARTER_TURN_TENTHS,
        _ => return -1,
    };
    let target = (legs[i] + HALF_TURN_TENTHS + offset).rem_euclid(TENTHS_PER_TURN);
    let mut best: i32 = -1;
    let mut best_off = i32::MAX;
    for (k, &b) in legs.iter().enumerate() {
        if k == i || classify_turn(legs, from, k as i32) != turn {
            continue;
        }
        // Strictly nearer only, so a tie keeps the lowest index.
        let off = ang_diff(b, target);
        if off < best_off {
            best = k as i32;
            best_off = off;
        }
    }
    best
}

/// `from << 8 | turn`. KEY_INVALID when `from` is outside 0 to 255 or `turn` is not one of
/// the four turn classes.
pub fn movement_key(from: i32, turn: u32) -> u32 {
    if !(0..=255).contains(&from) || turn > U_TURN {
        return KEY_INVALID;
    }
    ((from as u32) << 8) | turn
}

/// Mirror image of a turn class: LEFT and RIGHT swap, STRAIGHT and U_TURN stay.
/// `classify_turn(to, from) == mirror(classify_turn(from, to))` for two different legs.
pub fn mirror(turn: u32) -> u32 {
    match turn {
        LEFT => RIGHT,
        RIGHT => LEFT,
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrap_diff_is_antisymmetric_off_the_seam() {
        for d in [-3595, -2000, -1800, -450, 0, 450, 1799, 1800, 3002] {
            let (a, b) = (wrap_diff(d), wrap_diff(-d));
            if d == 1800 || d == -1800 {
                assert_eq!((a, b), (1800, 1800));
            } else {
                assert_eq!(a, -b, "d = {d}");
            }
        }
    }
}

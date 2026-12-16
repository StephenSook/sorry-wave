//! Turn classes, turn snapping and movement keys.
//!
//! A movement goes in on its approach leg (`from`) and out on its exit leg (`to`). The
//! travel heading coming in is `bearing(from) + 180`. The exit heading is `bearing(to)`.
//!
//! Every angle here is in integer tenths of a degree (see [`crate::legs`]), so the class
//! boundaries are exact. `delta` is the exit heading minus the approach heading, wrapped
//! into (-1800, 1800]. Positive is clockwise, which is a right turn on a compass. The class
//! is the nearest of four canonical turns:
//! - STRAIGHT: `|delta| <= 450` (45.0 degrees)
//! - RIGHT: `450 < delta < 1350`
//! - LEFT: `-1350 < delta < -450`
//! - U_TURN: `|delta| >= 1350` (135.0 degrees), and always when `from == to`
//!
//! So a different leg pointing back within 45 degrees of the approach leg is a U_TURN by
//! class. `snap_movement(from, U_TURN)` still only ever returns `from` itself.
//!
//! Snapping is the inverse, from the exit rule: the exit leg is the leg nearest
//! `heading` (STRAIGHT), `heading + 90` (RIGHT) or `heading - 90` (LEFT), under the same
//! unplaced rule as [`crate::legs::nearest_leg`]. U_TURN exits on the approach leg.

use crate::legs::{HALF_TURN_TENTHS, TENTHS_PER_TURN, nearest_leg, wrap_diff};

pub const STRAIGHT: u32 = 0;
pub const LEFT: u32 = 1;
pub const RIGHT: u32 = 2;
pub const U_TURN: u32 = 3;
/// Returned by [`classify_turn`] when a leg index is out of range.
pub const TURN_INVALID: u32 = 255;
/// Returned by [`movement_key`] for a leg or turn that cannot form a key.
pub const KEY_INVALID: u32 = u32::MAX;

/// Largest straight turn, in tenths (45.0 degrees).
const STRAIGHT_MAX_TENTHS: i32 = 450;
/// Smallest U-turn, in tenths (135.0 degrees).
const U_TURN_MIN_TENTHS: i32 = 1350;
/// A quarter turn, in tenths.
const QUARTER_TURN_TENTHS: i32 = 900;

fn leg(legs: &[i32], index: i32) -> Option<i32> {
    if index < 0 {
        return None;
    }
    legs.get(index as usize).copied()
}

/// Signed turn angle, in tenths, from approach leg bearing `b_from` to exit leg bearing
/// `b_to` (both tenths in [0, 3600)).
///
/// Written so that swapping the two legs negates it exactly (see `wrap_diff`):
/// `e = wrap_diff(b_to - b_from)`, then `delta = e - 1800` when `e > 0`, else `e + 1800`.
pub fn turn_delta(b_from: i32, b_to: i32) -> i32 {
    let e = wrap_diff(b_to - b_from);
    if e > 0 { e - HALF_TURN_TENTHS } else { e + HALF_TURN_TENTHS }
}

/// Class of the turn from leg `from` to leg `to`: STRAIGHT, LEFT, RIGHT or U_TURN, or
/// TURN_INVALID when either index is out of range. `legs` are bearings in tenths.
pub fn classify_turn(legs: &[i32], from: i32, to: i32) -> u32 {
    let (Some(b_from), Some(b_to)) = (leg(legs, from), leg(legs, to)) else {
        return TURN_INVALID;
    };
    if from == to {
        return U_TURN;
    }
    let delta = turn_delta(b_from, b_to);
    let size = delta.abs();
    if size <= STRAIGHT_MAX_TENTHS {
        STRAIGHT
    } else if size >= U_TURN_MIN_TENTHS {
        U_TURN
    } else if delta > 0 {
        RIGHT
    } else {
        LEFT
    }
}

/// Exit leg for a turn made from approach leg `from`, or -1 when the corner has no such
/// exit (or the input is out of range). `legs` are bearings in tenths.
///
/// Round trip: whenever this returns `to >= 0`, `classify_turn(from, to) == turn`. The
/// final check enforces that on the exact class boundaries (a leg exactly 45.0 degrees
/// between STRAIGHT and RIGHT belongs to STRAIGHT, so a RIGHT snap refuses it).
pub fn snap_movement(legs: &[i32], from: i32, turn: u32) -> i32 {
    let Some(b_from) = leg(legs, from) else {
        return -1;
    };
    let offset = match turn {
        U_TURN => return from,
        STRAIGHT => 0,
        RIGHT => QUARTER_TURN_TENTHS,
        LEFT => -QUARTER_TURN_TENTHS,
        _ => return -1,
    };
    let target = (b_from + HALF_TURN_TENTHS + offset).rem_euclid(TENTHS_PER_TURN);
    let to = nearest_leg(legs, target);
    if to < 0 || to == from || classify_turn(legs, from, to) != turn {
        return -1;
    }
    to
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

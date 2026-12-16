//! Leg bearings and the compass-heading-to-leg rule.
//!
//! A leg is one arm of the corner, stored as its OUTWARD bearing: the compass direction
//! from the corner centre out along that street, in degrees.
//!
//! # Integer tenths
//!
//! Placement, classification and snapping compare angles in integer tenths of a degree,
//! never in floating point. The Python bake (`place_leg` in scripts/data/snapshot_lib.py)
//! uses the same contract, and kernel/fixtures/boundaries.json holds both to the same
//! answers. Float comparisons cannot: in doubles `16.4 - 1.4` is `14.999999999999998`, so a
//! margin of exactly 15 degrees would be refused.
//!
//! The conversion ([`to_tenths`]): normalise into [0, 360) in f64, then
//! `t = floor(x * 10 + 0.5)`, and 3600 becomes 0. An exact half rounds up, not to even.
//! Bearings arrive as f32 in the scratch buffer and headings as an f32 argument; both are
//! widened to f64 before the formula. Inputs carry at most one decimal place (corner
//! bearings are baked to 0.1, and headings come from compass words), so rounding to tenths
//! never moves a real input. Arc drawing keeps the f64 bearings.
//!
//! # Approach-leg convention
//!
//! A heading is the compass direction a person was travelling while coming in. They came
//! FROM the opposite direction, so the approach leg is the leg whose outward bearing is
//! nearest to `heading + 180`. The match is refused (unplaced, -1) when:
//! - the best leg is more than [`MAX_OFF_TENTHS`] (45.0 degrees) from `heading + 180`, or
//! - the best leg beats the runner-up by less than [`MIN_MARGIN_TENTHS`] (15.0 degrees).
//!
//! Worked through on the legs 118, 295, 149, 334 (indices 0 to 3):
//! - heading 298: target 478 mod 360 = 118. Leg 118 is 0 off, runner-up 149 is 31 off.
//!   0 <= 45 and 31 - 0 >= 15, so leg 0 (the 118 leg).
//! - heading 329: target 149. Leg 149 is 0 off, runner-up 118 is 31 off. Leg 2 (149).
//! - heading 40: target 220. Offsets 102 (118), 75 (295), 71 (149), 114 (334).
//!   Best is 71 > 45, so -1.
//! - heading 134.5: target 314.5. Offsets 19.5 (295) and 19.5 (334): a tie, margin 0 < 15,
//!   so -1.
//!
//! Using the heading itself (no + 180) fails the first case: 298 is 3 off leg 295.

/// Tenths of a degree in a full turn.
pub const TENTHS_PER_TURN: i32 = 3600;
/// Tenths of a degree in a half turn.
pub const HALF_TURN_TENTHS: i32 = 1800;
/// Largest offset, in tenths, between a target bearing and the chosen leg (45.0 degrees).
pub const MAX_OFF_TENTHS: i32 = 450;
/// Smallest lead, in tenths, the chosen leg must hold over the runner-up (15.0 degrees).
pub const MIN_MARGIN_TENTHS: i32 = 150;

/// Wraps any finite angle into [0, 360). Non-finite input returns NaN.
pub fn norm360(x: f64) -> f64 {
    if !x.is_finite() {
        return f64::NAN;
    }
    // fmod is exact and keeps the sign of x, so r is in (-360, 360).
    let r = libm::fmod(x, 360.0);
    let r = if r < 0.0 { r + 360.0 } else { r };
    // r + 360 can round up to exactly 360. Adding 0.0 turns -0.0 into 0.0.
    if r >= 360.0 { 0.0 } else { r + 0.0 }
}

/// An angle in degrees as integer tenths in [0, 3600), or None when it is not finite.
/// `floor(norm360(x) * 10 + 0.5)`, with 3600 read as 0.
pub fn to_tenths(x: f64) -> Option<i32> {
    if !x.is_finite() {
        return None;
    }
    // norm360 is in [0, 360), so t is in [0, 3600] and the cast is exact.
    let t = libm::floor(norm360(x) * 10.0 + 0.5) as i32;
    Some(if t == TENTHS_PER_TURN { 0 } else { t })
}

/// Wraps a difference of two angles in [0, 3600) tenths into (-1800, 1800].
///
/// Exactly antisymmetric: `wrap_diff(-d) == -wrap_diff(d)` for every `d` except 1800 and
/// -1800, which both map to 1800. The turn classifier relies on this for its mirror
/// property.
pub fn wrap_diff(d: i32) -> i32 {
    if d > HALF_TURN_TENTHS {
        d - TENTHS_PER_TURN
    } else if d <= -HALF_TURN_TENTHS {
        d + TENTHS_PER_TURN
    } else {
        d
    }
}

/// Unsigned angle between two bearings in [0, 3600) tenths, in [0, 1800].
pub fn ang_diff(a: i32, b: i32) -> i32 {
    wrap_diff(a - b).abs()
}

/// Index of the leg whose bearing is nearest `target`, or -1 under the unplaced rule.
/// Bearings and target are tenths in [0, 3600).
pub fn nearest_leg(legs: &[i32], target: i32) -> i32 {
    let mut best: i32 = -1;
    let mut best_off = i32::MAX;
    let mut runner_up_off = i32::MAX;
    for (i, &bearing) in legs.iter().enumerate() {
        let off = ang_diff(bearing, target);
        if off < best_off {
            runner_up_off = best_off;
            best_off = off;
            best = i as i32;
        } else if off < runner_up_off {
            // An exact tie lands here, so the margin below becomes 0.
            runner_up_off = off;
        }
    }
    if best < 0 || best_off > MAX_OFF_TENTHS {
        return -1;
    }
    if runner_up_off != i32::MAX && runner_up_off - best_off < MIN_MARGIN_TENTHS {
        return -1;
    }
    best
}

/// The approach leg for a travel heading in degrees: nearest to `heading + 180`, or -1.
///
/// The heading is reduced into [0, 360) and converted to tenths before the half turn is
/// added, so a huge finite heading keeps its 180. A non-finite heading matches nothing.
pub fn leg_for_heading(legs: &[i32], heading_deg: f64) -> i32 {
    match to_tenths(heading_deg) {
        Some(h) => nearest_leg(legs, (h + HALF_TURN_TENTHS) % TENTHS_PER_TURN),
        None => -1,
    }
}

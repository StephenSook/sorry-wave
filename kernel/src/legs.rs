//! Leg bearings and the compass-heading-to-leg rule.
//!
//! A leg is one arm of the corner, stored as its OUTWARD bearing: the compass direction
//! from the corner centre out along that street, in degrees.
//!
//! # Precision
//!
//! Bearings and headings arrive as f32 (in the scratch buffer and as export arguments), but
//! every angle is widened to f64 before any arithmetic, and the stored legs are f64. A
//! heading is reduced into [0, 360) before the half turn is added. In f32, `2^32 + 180`
//! rounds back to `2^32`, and `0.000001 + 180` rounds to exactly 180, which moved values
//! across the 45 degree boundary.
//!
//! # Approach-leg convention
//!
//! A heading is the compass direction a person was travelling while coming in. They came
//! FROM the opposite direction, so the approach leg is the leg whose outward bearing is
//! nearest to `heading + 180`. The match is refused (unplaced, -1) when:
//! - the best leg is more than [`MAX_OFF_DEG`] (45) degrees from `heading + 180`, or
//! - the best leg beats the runner-up by less than [`MIN_MARGIN_DEG`] (15) degrees.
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

/// Largest offset, in degrees, between a target bearing and the chosen leg.
pub const MAX_OFF_DEG: f64 = 45.0;
/// Smallest lead, in degrees, the chosen leg must hold over the runner-up.
pub const MIN_MARGIN_DEG: f64 = 15.0;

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

/// Wraps a difference of two angles in [0, 360) into (-180, 180].
///
/// Exactly antisymmetric: `wrap_diff(-d) == -wrap_diff(d)` for every `d` except 180 and
/// -180, which both map to 180. IEEE rounding is symmetric, so `fl(d - 360)` equals
/// `-fl(-d + 360)`. The turn classifier relies on this for its mirror property.
pub fn wrap_diff(d: f64) -> f64 {
    if d > 180.0 {
        d - 360.0
    } else if d <= -180.0 {
        d + 360.0
    } else {
        d
    }
}

/// Unsigned angle between two bearings already in [0, 360), in [0, 180].
pub fn ang_diff(a: f64, b: f64) -> f64 {
    let d = wrap_diff(a - b);
    if d < 0.0 { -d } else { d }
}

/// Index of the leg whose bearing is nearest `target`, or -1 under the unplaced rule.
/// `legs` must already be in [0, 360). A NaN target matches nothing.
pub fn nearest_leg(legs: &[f64], target: f64) -> i32 {
    let mut best: i32 = -1;
    let mut best_off = f64::INFINITY;
    let mut runner_up_off = f64::INFINITY;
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
    if best < 0 || !(best_off <= MAX_OFF_DEG) {
        return -1;
    }
    if runner_up_off.is_finite() && runner_up_off - best_off < MIN_MARGIN_DEG {
        return -1;
    }
    best
}

/// The approach leg for a travel heading: nearest to `heading + 180`, or -1.
///
/// The heading is reduced into [0, 360) before the half turn is added, so a huge finite
/// heading keeps its 180.
pub fn leg_for_heading(legs: &[f64], heading_deg: f64) -> i32 {
    nearest_leg(legs, norm360(norm360(heading_deg) + 180.0))
}

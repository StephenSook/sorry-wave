//! Arrow paths: a quadratic Bezier from the approach lane to the exit lane.
//!
//! Traffic keeps right. The path starts [`ARC_ARM_M`] metres out on the approach leg,
//! shifted `lane_offset_m` to the right of the inbound travel direction, and ends the same
//! distance out on the exit leg, shifted to the right of the outbound direction.
//!
//! The control point is where the inbound and outbound lane lines meet. When they do not
//! meet ahead of both ends (parallel, as for straight-through or a U-turn, or crossing
//! behind a sharp turn), it falls back to a point between the ends pulled towards the
//! centre: the midpoint for a straight path, the corner centre for a U-turn.

use core::f64::consts::PI;

use crate::buf::write_f32;

/// Distance from the corner centre to each end of an arrow, in metres.
pub const ARC_ARM_M: f64 = 30.0;
/// Largest accepted lane offset, in metres either side.
pub const ARC_MAX_OFFSET_M: f32 = 50.0;
/// Fewest points in a path.
pub const ARC_MIN_POINTS: u32 = 2;

type V = (f64, f64);

fn unit(bearing_deg: f64) -> V {
    let r = bearing_deg * (PI / 180.0);
    (libm::sin(r), libm::cos(r))
}

/// Unit vector 90 degrees clockwise of a travel heading: the right-hand side.
fn right_of(heading_deg: f64) -> V {
    unit(heading_deg + 90.0)
}

fn add(a: V, b: V) -> V {
    (a.0 + b.0, a.1 + b.1)
}

fn scale(a: V, k: f64) -> V {
    (a.0 * k, a.1 * k)
}

fn cross(a: V, b: V) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

/// Writes `n_pts` (x, y) f32 pairs into `out` and returns the count written. Returns 0 for
/// an out-of-range leg, a non-finite or too large lane offset, fewer than 2 points, or
/// more points than `out` can hold.
pub fn arc_path(
    legs: &[f32],
    from: i32,
    to: i32,
    lane_offset_m: f32,
    n_pts: u32,
    out: &mut [u8],
) -> u32 {
    let pick = |i: i32| if i < 0 { None } else { legs.get(i as usize).copied() };
    let (Some(b_from), Some(b_to)) = (pick(from), pick(to)) else {
        return 0;
    };
    let fits = (n_pts as usize).checked_mul(8).is_some_and(|bytes| bytes <= out.len());
    // The range test is false for NaN, so it also refuses non-finite offsets.
    let lane_ok = lane_offset_m >= -ARC_MAX_OFFSET_M && lane_offset_m <= ARC_MAX_OFFSET_M;
    if !lane_ok || n_pts < ARC_MIN_POINTS || !fits {
        return 0;
    }
    let (b_from, b_to, lane) = (b_from as f64, b_to as f64, lane_offset_m as f64);

    let heading_in = b_from + 180.0;
    let heading_out = b_to;
    let start = add(scale(unit(b_from), ARC_ARM_M), scale(right_of(heading_in), lane));
    let end = add(scale(unit(b_to), ARC_ARM_M), scale(right_of(heading_out), lane));
    let dir_in = unit(heading_in);
    let dir_out = unit(heading_out);

    // start + t * dir_in == end - s * dir_out, solved for t and s.
    let denom = cross(dir_in, dir_out);
    let gap = (end.0 - start.0, end.1 - start.1);
    let mut control = None;
    if libm::fabs(denom) > 1e-6 {
        let t = cross(gap, dir_out) / denom;
        let s = cross(dir_in, gap) / denom;
        if t > 0.0 && s > 0.0 && t < 4.0 * ARC_ARM_M && s < 4.0 * ARC_ARM_M {
            control = Some(add(start, scale(dir_in, t)));
        }
    }
    let control = control.unwrap_or_else(|| {
        let mid = scale(add(start, end), 0.5);
        if dir_in.0 * dir_out.0 + dir_in.1 * dir_out.1 > 0.0 { mid } else { (0.0, 0.0) }
    });

    let last = (n_pts - 1) as f64;
    for k in 0..n_pts {
        let t = k as f64 / last;
        let u = 1.0 - t;
        let p = add(add(scale(start, u * u), scale(control, 2.0 * u * t)), scale(end, t * t));
        let o = k as usize * 8;
        if !(write_f32(out, o, p.0 as f32) && write_f32(out, o + 4, p.1 as f32)) {
            return k;
        }
    }
    n_pts
}

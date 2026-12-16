//! Known-answer tests on the host, against the same code the wasm file is built from.

use sorry_kernel::{
    BUF_CAP, KEY_INVALID, Kernel, LEFT, MAX_LEGS, MAX_RECORDS, RIGHT, Record, STRAIGHT,
    TURN_INVALID, U_TURN, arc::ARC_ARM_M, legs, movement, project,
};

fn kernel_with_legs(bearings: &[f32]) -> Box<Kernel> {
    let mut k = Box::new(Kernel::new());
    let mut input = vec![0u8; bearings.len() * 4];
    for (i, b) in bearings.iter().enumerate() {
        input[i * 4..i * 4 + 4].copy_from_slice(&b.to_le_bytes());
    }
    assert_eq!(k.legs_load(&input, bearings.len() as u32), bearings.len() as i32);
    k
}

fn read_pairs(out: &[u8], n: u32) -> Vec<(f32, f32)> {
    (0..n as usize)
        .map(|i| {
            let o = i * 8;
            let x = f32::from_le_bytes(out[o..o + 4].try_into().unwrap());
            let y = f32::from_le_bytes(out[o + 4..o + 8].try_into().unwrap());
            (x, y)
        })
        .collect()
}

fn read_u32s(out: &[u8], n: u32) -> Vec<u32> {
    (0..n as usize).map(|i| u32::from_le_bytes(out[i * 4..i * 4 + 4].try_into().unwrap())).collect()
}

fn encode(records: &[Record]) -> Vec<u8> {
    let mut b = Vec::with_capacity(records.len() * 12);
    for r in records {
        b.extend_from_slice(&r.x.to_le_bytes());
        b.extend_from_slice(&r.y.to_le_bytes());
        b.push(r.from_leg as u8);
        b.push(r.turn);
        b.extend_from_slice(&r.flags.to_le_bytes());
    }
    b
}

fn rel_close(a: f64, b: f64, tol: f64) -> bool {
    ((a - b) / b).abs() <= tol
}

#[test]
fn projection_one_degree_matches_the_constants() {
    let mut k = Kernel::new();
    k.set_origin(0.0, 0.0);
    assert!(rel_close(k.to_local_x(1.0), 111_320.0, 1e-6), "x {}", k.to_local_x(1.0));
    assert!(rel_close(k.to_local_y(1.0), 110_540.0, 1e-6), "y {}", k.to_local_y(1.0));
    // Unset origin behaves as (0, 0).
    let fresh = Kernel::new();
    assert_eq!(fresh.to_local_x(1.0), 111_320.0);
    // At latitude 60, a degree of longitude is half as long.
    k.set_origin(60.0, -84.0);
    assert!(rel_close(k.to_local_x(-83.0), 55_660.0, 1e-9), "x60 {}", k.to_local_x(-83.0));
    assert_eq!(k.to_local_y(60.0), 0.0);
}

#[test]
fn bearing_is_compass_degrees() {
    assert_eq!(project::bearing(0.0, 0.0, 0.0, 1.0), 0.0);
    assert_eq!(project::bearing(0.0, 0.0, 1.0, 0.0), 90.0);
    assert_eq!(project::bearing(0.0, 0.0, 0.0, -1.0), 180.0);
    assert_eq!(project::bearing(0.0, 0.0, -1.0, 0.0), 270.0);
    assert!((project::bearing(0.0, 0.0, 1.0, 1.0) - 45.0).abs() < 1e-12);
    assert_eq!(project::bearing(3.0, 4.0, 3.0, 4.0), 0.0);
    assert!(project::bearing(f64::NAN, 0.0, 0.0, 1.0).is_nan());
}

/// A non-finite origin makes both projections NaN, and so does a non-finite coordinate.
/// Before, origin (0, inf) gave x = -inf and y = 110540, a partly valid answer.
#[test]
fn non_finite_origin_or_destination_projects_to_nan() {
    for (lat0, lon0) in [(0.0, f64::INFINITY), (f64::NAN, 0.0), (f64::NEG_INFINITY, -84.0)] {
        let origin = project::Origin::new(lat0, lon0);
        assert!(origin.to_local_x(1.0).is_nan(), "origin ({lat0}, {lon0}) x");
        assert!(origin.to_local_y(1.0).is_nan(), "origin ({lat0}, {lon0}) y");
        let mut k = Kernel::new();
        k.set_origin(lat0, lon0);
        assert!(k.to_local_x(1.0).is_nan() && k.to_local_y(1.0).is_nan());
    }
    let origin = project::Origin::new(33.9, -84.5);
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert!(origin.to_local_x(bad).is_nan(), "lon {bad}");
        assert!(origin.to_local_y(bad).is_nan(), "lat {bad}");
    }
    assert!(origin.to_local_x(-84.4).is_finite() && origin.to_local_y(34.0).is_finite());
}

/// The longitude difference is wrapped into [-180, 180) before it becomes metres, so a
/// corner on the date line keeps its neighbours a few metres away, not 40,000 km.
#[test]
fn projection_wraps_the_longitude_difference_across_the_date_line() {
    let east = project::Origin::new(0.0, 179.9999);
    let x = east.to_local_x(-179.9999);
    assert!((x - 22.264).abs() < 1e-3, "x {x}");
    let west = project::Origin::new(0.0, -179.9999);
    let x = west.to_local_x(179.9999);
    assert!((x + 22.264).abs() < 1e-3, "x {x}");
    // Exactly half way round is -180, the closed end of [-180, 180).
    let zero = project::Origin::new(0.0, 0.0);
    assert_eq!(zero.to_local_x(180.0), -180.0 * 111_320.0);
    assert_eq!(zero.to_local_x(-180.0), -180.0 * 111_320.0);
    assert_eq!(zero.to_local_x(540.0), -180.0 * 111_320.0);
    assert_eq!(zero.to_local_x(361.0), 111_320.0);
    assert_eq!(zero.to_local_x(-1.0), -111_320.0);
}

/// Equal points return exactly 0, including when a coordinate differs only in the sign of
/// zero: atan2(+0, -0) is pi, which would read as due south.
#[test]
fn bearing_of_equal_points_is_zero_even_with_negative_zero() {
    for (x0, y0, x1, y1) in [
        (0.0, 0.0, 0.0, -0.0),
        (0.0, -0.0, 0.0, 0.0),
        (-0.0, 0.0, 0.0, -0.0),
        (0.0, 0.0, -0.0, -0.0),
        (5.0, -2.5, 5.0, -2.5),
    ] {
        let b = project::bearing(x0, y0, x1, y1);
        assert_eq!(b.to_bits(), 0.0f64.to_bits(), "({x0}, {y0}) to ({x1}, {y1}) gave {b}");
    }
}

/// The plan's four known answers on legs 118, 295, 149, 334 (indices 0, 1, 2, 3).
/// Convention: the approach leg is the leg whose outward bearing is nearest heading + 180.
#[test]
fn leg_for_heading_known_answers() {
    let k = kernel_with_legs(&[118.0, 295.0, 149.0, 334.0]);

    // 298 + 180 = 478, mod 360 = 118. Offsets: 118 -> 0, 149 -> 31, 295 -> 177, 334 -> 144.
    // Best 0 <= 45; margin 31 - 0 = 31 >= 15. So the 118 leg, index 0.
    assert_eq!(k.leg_for_heading(298.0), 0);

    // 329 + 180 = 509, mod 360 = 149. Offsets: 149 -> 0, 118 -> 31. Margin 31. Index 2.
    assert_eq!(k.leg_for_heading(329.0), 2);

    // 40 + 180 = 220. Offsets: 118 -> 102, 295 -> 75, 149 -> 71, 334 -> 114.
    // Best 71 > 45, so unplaced.
    assert_eq!(k.leg_for_heading(40.0), -1);

    // 134.5 + 180 = 314.5. Offsets: 295 -> 19.5, 334 -> 19.5. A tie: margin 0 < 15.
    assert_eq!(k.leg_for_heading(134.5), -1);

    // The other convention (nearest to the heading itself) gives the wrong first answer:
    // 298 is 3 off the 295 leg (index 1), not the 118 leg. (Bearings in tenths.)
    assert_eq!(k.legs_tenths(), &[1180, 2950, 1490, 3340]);
    assert_eq!(legs::nearest_leg(k.legs_tenths(), 2980), 1);
}

#[test]
fn leg_for_heading_edges() {
    let empty = Kernel::new();
    assert_eq!(empty.leg_for_heading(0.0), -1);
    let one = kernel_with_legs(&[90.0]);
    // One leg, no runner-up: only the 45 degree rule applies. 270 + 180 = 90.
    assert_eq!(one.leg_for_heading(270.0), 0);
    assert_eq!(one.leg_for_heading(225.0), 0); // 45 off: allowed
    assert_eq!(one.leg_for_heading(224.0), -1); // 46 off
    assert_eq!(one.leg_for_heading(f32::NAN), -1);
    assert_eq!(one.leg_for_heading(f32::INFINITY), -1);
    // Wrap at 0/360: legs 350 and 100, heading 175 -> target 355, 5 off the 350 leg.
    let wrap = kernel_with_legs(&[350.0, 100.0]);
    assert_eq!(wrap.leg_for_heading(175.0), 0);
    // -10 and 710 are the same bearing as 350.
    let wrapped = kernel_with_legs(&[-10.0, 710.0]);
    assert_eq!(wrapped.legs(), &[350.0, 350.0]);
    assert_eq!(wrapped.legs_tenths(), &[3500, 3500]);
}

/// Review M3: a huge finite heading. 2^32 mod 360 is 256, so the target is 76 and the
/// answer is the 76 leg. In f32, 2^32 + 180 rounds back to 2^32 and the 180 was lost, so the
/// old code picked the 256 leg. The heading is now reduced first, then shifted.
#[test]
fn huge_heading_is_reduced_before_the_half_turn() {
    let k = kernel_with_legs(&[76.0, 256.0]);
    assert_eq!(k.leg_for_heading(4_294_967_296.0), 0);
    assert_eq!(k.leg_for_heading(-4_294_967_296.0), 1); // -2^32 mod 360 = 104, target 284
}

/// Review M5: boundaries are exact. In f32, 0.000001 + 180 rounded to exactly 180 and moved
/// a value across the 45 degree line. Angles are now compared in integer tenths, so 45.0 is
/// in, 45.1 is out, and a sub-tenth input rounds to its tenth first (the contract in
/// kernel/src/legs.rs: inputs carry at most one decimal place).
#[test]
fn boundaries_are_exact_in_tenths() {
    let one = kernel_with_legs(&[135.0]);
    assert_eq!(one.leg_for_heading(0.0), 0); // exactly 45.0 off: allowed
    assert_eq!(one.leg_for_heading(0.1), -1); // 45.1 off
    assert_eq!(one.leg_for_heading(359.9), 0); // 44.9 off
    assert_eq!(one.leg_for_heading(0.000001), 0); // rounds to 0.0, so exactly 45.0 off
    // Approach on the 0.1 leg (heading 180.1), exit on 135: 45.1 degrees to the left.
    let k = kernel_with_legs(&[0.1, 135.0]);
    assert_eq!(k.classify_turn(0, 1), LEFT);
    assert_eq!(k.classify_turn(1, 0), RIGHT);
    // On exactly 45.0 the turn is STRAIGHT.
    let k = kernel_with_legs(&[0.0, 135.0]);
    assert_eq!(k.classify_turn(0, 1), STRAIGHT);
    assert_eq!(k.classify_turn(1, 0), STRAIGHT);
}

/// The tenths conversion: floor(x * 10 + 0.5) after reducing into [0, 360), 3600 read as 0.
#[test]
fn to_tenths_rounds_half_up_and_wraps() {
    assert_eq!(legs::to_tenths(1.3), Some(13));
    assert_eq!(legs::to_tenths(1.3f32 as f64), Some(13));
    assert_eq!(legs::to_tenths(16.3f32 as f64), Some(163));
    assert_eq!(legs::to_tenths(0.25), Some(3)); // exact half rounds up, not to even
    assert_eq!(legs::to_tenths(15.25), Some(153));
    assert_eq!(legs::to_tenths(0.15), Some(2)); // 0.15 is 0.1499999... in binary, times 10 is 1.5
    assert_eq!(legs::to_tenths(359.96), Some(0));
    assert_eq!(legs::to_tenths(-0.04), Some(0));
    assert_eq!(legs::to_tenths(-0.0), Some(0));
    assert_eq!(legs::to_tenths(-90.0), Some(2700));
    assert_eq!(legs::to_tenths(4_294_967_296.0), Some(2560));
    assert_eq!(legs::to_tenths(f64::NAN), None);
    assert_eq!(legs::to_tenths(f64::NEG_INFINITY), None);
}

#[test]
fn legs_load_rejects_bad_input_and_keeps_old_legs() {
    let mut k = kernel_with_legs(&[0.0, 90.0]);
    let nan = f32::NAN.to_le_bytes();
    assert_eq!(k.legs_load(&nan, 1), -1);
    assert_eq!(k.legs(), &[0.0, 90.0]);
    assert_eq!(k.legs_load(&[0u8; 4 * (MAX_LEGS + 1)], MAX_LEGS as u32 + 1), -1);
    assert_eq!(k.legs(), &[0.0, 90.0]);
    assert_eq!(k.legs_load(&[], 0), 0);
    assert!(k.legs().is_empty());
}

#[test]
fn classify_turn_on_a_cardinal_corner() {
    // Indices: 0 north, 1 east, 2 south, 3 west.
    let k = kernel_with_legs(&[0.0, 90.0, 180.0, 270.0]);
    // In from the south leg (travelling north).
    assert_eq!(k.classify_turn(2, 0), STRAIGHT);
    assert_eq!(k.classify_turn(2, 1), RIGHT);
    assert_eq!(k.classify_turn(2, 3), LEFT);
    assert_eq!(k.classify_turn(2, 2), U_TURN);
    for i in 0..4 {
        assert_eq!(k.classify_turn(i, i), U_TURN, "leg {i}");
        for j in 0..4 {
            if i != j {
                assert_eq!(
                    k.classify_turn(j, i),
                    movement::mirror(k.classify_turn(i, j)),
                    "mirror {i} {j}"
                );
            }
        }
    }
    assert_eq!(k.classify_turn(-1, 0), TURN_INVALID);
    assert_eq!(k.classify_turn(0, 4), TURN_INVALID);
}

#[test]
fn snap_movement_on_a_cardinal_corner_and_a_tee() {
    let k = kernel_with_legs(&[0.0, 90.0, 180.0, 270.0]);
    assert_eq!(k.snap_movement(2, STRAIGHT), 0);
    assert_eq!(k.snap_movement(2, RIGHT), 1);
    assert_eq!(k.snap_movement(2, LEFT), 3);
    assert_eq!(k.snap_movement(2, U_TURN), 2);
    assert_eq!(k.snap_movement(2, 4), -1);
    assert_eq!(k.snap_movement(4, STRAIGHT), -1);

    // A tee with no west leg: a left turn from the south has no exit.
    let tee = kernel_with_legs(&[0.0, 90.0, 180.0]);
    assert_eq!(tee.snap_movement(2, LEFT), -1);
    assert_eq!(tee.snap_movement(2, RIGHT), 1);
}

#[test]
fn skewed_corner_turns() {
    // Legs 118, 295, 149, 334: the two streets cross only 31 degrees apart.
    let k = kernel_with_legs(&[118.0, 295.0, 149.0, 334.0]);
    // From the 118 leg the heading is 298. 295 is 3 off straight ahead and 334 is 36 off,
    // but only 118 and 295 pick each other as the straightest exit: one straight pair.
    assert_eq!(k.classify_turn(0, 1), STRAIGHT);
    assert_eq!(k.classify_turn(1, 0), STRAIGHT);
    assert_eq!(k.snap_movement(0, STRAIGHT), 1);
    // 334 is clockwise from 118 by more than 180 (anticlockwise by 144): a right turn.
    assert_eq!(k.classify_turn(0, 3), RIGHT);
    // 149 is 31 clockwise of 118: a (sharp) left turn, no longer a U_TURN.
    assert_eq!(k.classify_turn(0, 2), LEFT);
    assert_eq!(k.snap_movement(0, RIGHT), 3);
    assert_eq!(k.snap_movement(0, LEFT), 2);
    // 149 and 334 are the other straight pair.
    assert_eq!(k.classify_turn(2, 3), STRAIGHT);
}

/// The four baked corners (bearings from data/corners/*.json). Each skewed corner used to
/// have no LEFT or RIGHT from some leg, because every exit fell in the 45 degree straight
/// band or the 135 degree U_TURN band.
#[test]
fn skewed_corners_from_the_baked_data() {
    // nyc-atlantic-flatbush: atlantic-se 0, flatbush-se 1, atlantic-nw 2, flatbush-nw 3.
    let nyc = kernel_with_legs(&[117.0, 151.2, 296.8, 332.8]);
    assert_eq!(nyc.classify_turn(2, 3), LEFT);
    assert_eq!(nyc.classify_turn(2, 0), STRAIGHT);
    assert_eq!(nyc.classify_turn(2, 1), RIGHT);
    assert_eq!(nyc.classify_turn(0, 1), LEFT);
    assert_eq!(nyc.classify_turn(0, 2), STRAIGHT);
    assert_eq!(nyc.classify_turn(0, 3), RIGHT);
    // chi-halsted-roosevelt: roosevelt-e 0, halsted-s 1, roosevelt-w 2, halsted-n 3.
    let chi = kernel_with_legs(&[89.1, 178.8, 268.8, 359.1]);
    assert_eq!(chi.classify_turn(3, 0), LEFT);
    assert_eq!(chi.classify_turn(3, 1), STRAIGHT);
    assert_eq!(chi.classify_turn(3, 2), RIGHT);
    // ga-chastain-frey: chastain-e 0, barrett-lakes-se 1, chastain-sw 2, frey-nw 3.
    let chastain = kernel_with_legs(&[68.2, 149.3, 234.8, 319.2]);
    assert_eq!(chastain.classify_turn(3, 0), LEFT);
    assert_eq!(chastain.classify_turn(3, 1), STRAIGHT);
    assert_eq!(chastain.classify_turn(3, 2), RIGHT);
    // ga-frey-skipspann, a tee: frey-n 0, skip-spann-e 1, frey-sw 2. No straight exit from
    // Skip Spann: its straightest exit, frey-sw, is 57.7 degrees off.
    let tee = kernel_with_legs(&[1.6, 83.1, 205.4]);
    assert_eq!(tee.classify_turn(1, 2), LEFT);
    assert_eq!(tee.classify_turn(1, 0), RIGHT);
    assert_eq!(tee.snap_movement(1, STRAIGHT), -1);
    assert_eq!(tee.snap_movement(1, LEFT), 2);
    assert_eq!(tee.snap_movement(1, RIGHT), 0);
    // Frey Road itself bends 23.8 degrees through the tee and is still straight.
    assert_eq!(tee.classify_turn(0, 2), STRAIGHT);
}

#[test]
fn straight_pairs_are_mutual_and_turns_split_by_side() {
    // 0 and 170 pick each other: the straight pair. 200 is 20 off straight from 0 but 0 is
    // not its straightest exit (170 is 3 off), so 0 to 200 is RIGHT and 200 to 0 is LEFT.
    let k = kernel_with_legs(&[0.0, 100.0, 170.0, 200.0]);
    assert_eq!(k.classify_turn(0, 2), STRAIGHT);
    assert_eq!(k.classify_turn(2, 0), STRAIGHT);
    assert_eq!(k.classify_turn(0, 3), RIGHT);
    assert_eq!(k.classify_turn(3, 0), LEFT);
    // A tie for straightest gives neither leg a straight partner.
    let tie = kernel_with_legs(&[0.0, 160.0, 200.0]);
    assert_eq!(tie.classify_turn(0, 1), LEFT);
    assert_eq!(tie.classify_turn(0, 2), RIGHT);
    assert_eq!(tie.snap_movement(0, STRAIGHT), -1);
    // LEFT and RIGHT snap to the nearest leg of that class to from + 180 -/+ 90.
    let five = kernel_with_legs(&[0.0, 70.0, 120.0, 180.0, 270.0]);
    assert_eq!(five.classify_turn(3, 1), RIGHT);
    assert_eq!(five.classify_turn(3, 2), RIGHT);
    assert_eq!(five.snap_movement(3, RIGHT), 1); // 70 is 20 off the target 90, 120 is 30
    assert_eq!(five.snap_movement(3, LEFT), 4);
    assert_eq!(five.snap_movement(3, STRAIGHT), 0);
}

/// Duplicate bearings, which the coordinator's rule leaves open. An exact opposite is
/// always STRAIGHT, so two legs on the same bearing are both straight from the leg opposite
/// them. Two different legs on the SAME bearing are a U_TURN (going back the way you came),
/// the one case where a different leg is a U_TURN.
#[test]
fn duplicate_bearings() {
    let k = kernel_with_legs(&[0.0, 0.0, 180.0]);
    assert_eq!(k.classify_turn(0, 1), U_TURN);
    assert_eq!(k.classify_turn(1, 0), U_TURN);
    assert_eq!(k.classify_turn(0, 2), STRAIGHT);
    assert_eq!(k.classify_turn(1, 2), STRAIGHT);
    assert_eq!(k.classify_turn(2, 0), STRAIGHT);
    assert_eq!(k.classify_turn(2, 1), STRAIGHT);
    assert_eq!(k.snap_movement(2, STRAIGHT), 0); // lowest index of the two
    assert_eq!(k.snap_movement(0, U_TURN), 0);
}

#[test]
fn movement_key_packs_leg_and_turn() {
    assert_eq!(movement::movement_key(2, LEFT), (2 << 8) | 1);
    assert_eq!(movement::movement_key(255, U_TURN), (255 << 8) | 3);
    assert_eq!(movement::movement_key(-1, STRAIGHT), KEY_INVALID);
    assert_eq!(movement::movement_key(256, STRAIGHT), KEY_INVALID);
    assert_eq!(movement::movement_key(0, 4), KEY_INVALID);
}

#[test]
fn arc_path_straight_and_right_turn() {
    let k = kernel_with_legs(&[0.0, 90.0, 180.0, 270.0]);
    let mut out = vec![0u8; BUF_CAP];

    // South to north, 2 m right of travel: the line x = 2 from y = -30 to y = 30.
    let n = k.arc_path(2, 0, 2.0, 5, &mut out);
    assert_eq!(n, 5);
    let pts = read_pairs(&out, n);
    let arm = ARC_ARM_M as f32;
    for (i, (x, y)) in pts.iter().enumerate() {
        assert!((x - 2.0).abs() < 1e-4, "x {x}");
        let want = -arm + i as f32 * (2.0 * arm / 4.0);
        assert!((y - want).abs() < 1e-3, "y {y} want {want}");
    }

    // South to east: starts (2, -30), ends (30, -2), control point (2, -2), so the
    // midpoint is (0.25 * 2 + 0.5 * 2 + 0.25 * 30, 0.25 * -30 + 0.5 * -2 + 0.25 * -2).
    let n = k.arc_path(2, 1, 2.0, 3, &mut out);
    let pts = read_pairs(&out, n);
    let close = |p: (f32, f32), q: (f32, f32)| (p.0 - q.0).abs() < 1e-3 && (p.1 - q.1).abs() < 1e-3;
    assert!(close(pts[0], (2.0, -30.0)), "{:?}", pts[0]);
    assert!(close(pts[1], (9.0, -9.0)), "{:?}", pts[1]);
    assert!(close(pts[2], (30.0, -2.0)), "{:?}", pts[2]);

    // U-turn on the south leg: starts and ends on opposite sides of it.
    let n = k.arc_path(2, 2, 2.0, 3, &mut out);
    let pts = read_pairs(&out, n);
    assert!(close(pts[0], (2.0, -30.0)), "{:?}", pts[0]);
    assert!(close(pts[2], (-2.0, -30.0)), "{:?}", pts[2]);
    assert!(pts[1].1 > -30.0);

    // Refusals write nothing and return 0.
    assert_eq!(k.arc_path(2, 9, 2.0, 5, &mut out), 0);
    assert_eq!(k.arc_path(2, 0, f32::NAN, 5, &mut out), 0);
    assert_eq!(k.arc_path(2, 0, 51.0, 5, &mut out), 0);
    assert_eq!(k.arc_path(2, 0, 2.0, 1, &mut out), 0);
    assert_eq!(k.arc_path(2, 0, 2.0, (BUF_CAP / 8) as u32, &mut out), (BUF_CAP / 8) as u32);
    assert_eq!(k.arc_path(2, 0, 2.0, (BUF_CAP / 8) as u32 + 1, &mut out), 0);
}

fn sample_records() -> Vec<Record> {
    let r = |x: f32, y: f32, from_leg: i8, turn: u8| Record { x, y, from_leg, turn, flags: 7 };
    vec![
        r(1.0, 2.0, 2, RIGHT as u8),
        r(-3.0, 4.0, 2, RIGHT as u8),
        r(0.0, 39.9, 2, LEFT as u8),
        r(40.0, 0.0, -1, RIGHT as u8),  // unplaced
        r(5.0, 5.0, 2, 9),              // not a turn class
        r(30.0, 30.0, 2, RIGHT as u8),  // 42.4 m out
        r(0.0, -10.0, 0, STRAIGHT as u8),
    ]
}

#[test]
fn records_count_match_and_radius() {
    let mut k = kernel_with_legs(&[0.0, 90.0, 180.0, 270.0]);
    let recs = sample_records();
    assert_eq!(k.records_load(&encode(&recs), recs.len() as u32), recs.len() as i32);
    assert_eq!(k.records(), recs.as_slice());

    let south_right = movement::movement_key(2, RIGHT);
    assert_eq!(k.count_same_movement(south_right), 3);
    assert_eq!(k.count_same_movement(movement::movement_key(2, LEFT)), 1);
    assert_eq!(k.count_same_movement(KEY_INVALID), 0);

    let mut out = vec![0u8; BUF_CAP];
    let n = k.match_same_movement(south_right, &mut out);
    assert_eq!(read_u32s(&out, n), vec![0, 1, 5]);

    // Radius 40 around the centre: boundary included, 42.4 m excluded.
    let n = k.within_radius(0.0, 0.0, 40.0, &mut out);
    assert_eq!(read_u32s(&out, n), vec![0, 1, 2, 3, 4, 6]);
    assert_eq!(k.within_radius(0.0, 0.0, -1.0, &mut out), 0);
    assert_eq!(k.within_radius(0.0, 0.0, f32::NAN, &mut out), 0);

    assert_eq!(k.records_load(&[], MAX_RECORDS as u32 + 1), -1);
    assert_eq!(k.records().len(), recs.len());
}

#[test]
fn pile_layout_is_a_grid_on_the_approach_leg() {
    let mut k = kernel_with_legs(&[0.0, 90.0, 180.0, 270.0]);
    let recs: Vec<Record> = (0..12)
        .map(|i| Record { x: 0.0, y: 0.0, from_leg: 2, turn: (i % 2) as u8, flags: 0 })
        .collect();
    k.records_load(&encode(&recs), recs.len() as u32);
    let mut out = vec![0u8; BUF_CAP];

    let straight = movement::movement_key(2, STRAIGHT);
    let n = k.pile_layout(straight, 1.5, &mut out);
    assert_eq!(n, k.count_same_movement(straight));
    let pts = read_pairs(&out, n);
    // South leg: outward is -y. First row 2 spacings out, centred on x = 0.
    assert!((pts[0].1 + 3.0).abs() < 1e-5 && (pts[0].0 + 3.0).abs() < 1e-5, "{:?}", pts[0]);
    assert!((pts[5].1 + 4.5).abs() < 1e-5, "second row {:?}", pts[5]);
    for (a, p) in pts.iter().enumerate() {
        assert!(p.1 < 0.0, "on the south side {p:?}");
        for q in &pts[a + 1..] {
            let d = ((p.0 - q.0).powi(2) + (p.1 - q.1).powi(2)).sqrt();
            assert!(d >= 1.5 - 1e-4, "{p:?} {q:?} {d}");
        }
    }

    // The LEFT pile on the same leg uses its own band: no point within one spacing of the
    // STRAIGHT pile.
    let left = movement::movement_key(2, LEFT);
    let n_left = k.pile_layout(left, 1.5, &mut out);
    let left_pts = read_pairs(&out, n_left);
    for p in &left_pts {
        for q in &pts {
            let d = ((p.0 - q.0).powi(2) + (p.1 - q.1).powi(2)).sqrt();
            assert!(d >= 1.5, "{p:?} {q:?}");
        }
    }

    assert_eq!(k.pile_layout(KEY_INVALID, 1.5, &mut out), 0);
    assert_eq!(k.pile_layout(movement::movement_key(9, STRAIGHT), 1.5, &mut out), 0);
    assert_eq!(k.pile_layout(straight, 0.0, &mut out), 0);
    assert_eq!(k.pile_layout(straight, f32::INFINITY, &mut out), 0);
}

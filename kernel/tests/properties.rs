//! Property tests, 10,000 cases each: bearings stay in [0, 360), snap then classify
//! round-trips, turns mirror, and no export traps on any input.

use std::sync::Mutex;

use proptest::prelude::*;
use sorry_kernel::{
    BUF_CAP, Kernel, MAX_LEGS, Record, legs, movement, project, sw_abi_version, sw_arc_path,
    sw_bearing, sw_buf_cap, sw_classify_turn, sw_count_same_movement, sw_leg_for_heading,
    sw_legs_load, sw_match_same_movement, sw_movement_key, sw_pile_layout, sw_records_load,
    sw_set_origin, sw_snap_movement, sw_to_local_x, sw_to_local_y, sw_within_radius,
};

const CASES: u32 = 10_000;

/// The exports share one global kernel and buffer. Tests run on parallel threads, so every
/// test that calls an export holds this lock.
static EXPORTS: Mutex<()> = Mutex::new(());

fn config() -> ProptestConfig {
    ProptestConfig { cases: CASES, failure_persistence: None, ..ProptestConfig::default() }
}

fn leg_set() -> impl Strategy<Value = Vec<f32>> {
    prop::collection::vec(-720.0f32..720.0, 1..=8)
}

fn load(bearings: &[f32]) -> Box<Kernel> {
    let mut k = Box::new(Kernel::new());
    let bytes: Vec<u8> = bearings.iter().flat_map(|b| b.to_le_bytes()).collect();
    assert_eq!(k.legs_load(&bytes, bearings.len() as u32), bearings.len() as i32);
    k
}

proptest! {
    #![proptest_config(config())]

    #[test]
    fn bearing_is_in_range_for_finite_points(
        x0 in any::<f64>(), y0 in any::<f64>(), x1 in any::<f64>(), y1 in any::<f64>(),
    ) {
        let b = project::bearing(x0, y0, x1, y1);
        if x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite() {
            prop_assert!((0.0..360.0).contains(&b), "bearing {}", b);
        } else {
            prop_assert!(b.is_nan());
        }
    }

    #[test]
    fn wrapped_longitude_difference_is_in_range(d in -1.0e6f64..1.0e6) {
        let w = project::wrap_lon_diff(d);
        prop_assert!((-180.0..180.0).contains(&w), "wrap_lon_diff({}) = {}", d, w);
    }

    #[test]
    fn norm360_is_in_range_for_finite_angles(x in any::<f64>()) {
        let n = legs::norm360(x);
        if x.is_finite() {
            prop_assert!((0.0..360.0).contains(&n), "norm360({}) = {}", x, n);
        } else {
            prop_assert!(n.is_nan());
        }
    }

    #[test]
    fn tenths_are_in_range_and_match_the_formula(x in any::<f64>()) {
        match legs::to_tenths(x) {
            Some(t) => {
                prop_assert!(x.is_finite());
                prop_assert!((0..legs::TENTHS_PER_TURN).contains(&t), "to_tenths({}) = {}", x, t);
                let raw = (legs::norm360(x) * 10.0 + 0.5).floor() as i32;
                prop_assert_eq!(t, raw % legs::TENTHS_PER_TURN);
            }
            None => prop_assert!(!x.is_finite()),
        }
    }

    #[test]
    fn loaded_legs_are_in_range(raw in prop::collection::vec(any::<f32>(), 0..=MAX_LEGS)) {
        let mut k = Box::new(Kernel::new());
        let bytes: Vec<u8> = raw.iter().flat_map(|b| b.to_le_bytes()).collect();
        let r = k.legs_load(&bytes, raw.len() as u32);
        if raw.iter().all(|b| b.is_finite()) {
            prop_assert_eq!(r, raw.len() as i32);
            for &b in k.legs() {
                prop_assert!((0.0..360.0).contains(&b), "leg {}", b);
            }
            for &t in k.legs_tenths() {
                prop_assert!((0..legs::TENTHS_PER_TURN).contains(&t), "leg tenths {}", t);
            }
        } else {
            prop_assert_eq!(r, -1);
            prop_assert!(k.legs().is_empty());
        }
    }

    #[test]
    fn snap_then_classify_round_trips(
        bearings in leg_set(), from_pick in 0usize..8, turn in 0u32..4,
    ) {
        let k = load(&bearings);
        let from = (from_pick % bearings.len()) as i32;
        let to = k.snap_movement(from, turn);
        if to >= 0 {
            prop_assert!((to as usize) < bearings.len());
            prop_assert_eq!(k.classify_turn(from, to), turn, "from {} to {}", from, to);
        } else {
            prop_assert_eq!(to, -1);
            prop_assert!(turn != movement::U_TURN, "U_TURN always snaps to its own leg");
        }
    }

    /// Non-vacuous companion to the round trip (which holds trivially if snap refused
    /// everything): on a four-way cross with legs jittered up to 10 degrees, every turn
    /// from every leg snaps to the leg geometry predicts, worked out without the classifier.
    /// Leg i points near base + 90 i. Coming in on leg i, the heading is near
    /// base + 90 i + 180, so STRAIGHT exits on leg i + 2, RIGHT (+90) on leg i + 3 and
    /// LEFT (-90) on leg i + 1, all mod 4. Each target is at most 20 degrees off its leg
    /// and at least 70 off the next, so the 45 and 15 degree rules always pass.
    #[test]
    fn jittered_cross_snaps_every_turn_to_the_predicted_leg(
        base in 0.0f32..360.0, jitter in prop::array::uniform4(-10.0f32..10.0),
    ) {
        let bearings: Vec<f32> =
            (0..4).map(|i| base + 90.0 * i as f32 + jitter[i]).collect();
        let k = load(&bearings);
        for from in 0..4i32 {
            let expect = |step: i32| (from + step) % 4;
            prop_assert_eq!(k.snap_movement(from, movement::STRAIGHT), expect(2));
            prop_assert_eq!(k.snap_movement(from, movement::RIGHT), expect(3));
            prop_assert_eq!(k.snap_movement(from, movement::LEFT), expect(1));
            prop_assert_eq!(k.snap_movement(from, movement::U_TURN), from);
        }
    }

    #[test]
    fn classify_then_snap_finds_a_leg_of_the_same_class(
        bearings in leg_set(), a in 0usize..8, b in 0usize..8,
    ) {
        let k = load(&bearings);
        let (from, to) = ((a % bearings.len()) as i32, (b % bearings.len()) as i32);
        let turn = k.classify_turn(from, to);
        prop_assert!(turn <= movement::U_TURN);
        // Snapping may refuse (another leg too close), but anything it returns is a leg
        // the classifier puts in the same class.
        let snapped = k.snap_movement(from, turn);
        if snapped >= 0 {
            prop_assert_eq!(k.classify_turn(from, snapped), turn);
        }
    }

    #[test]
    fn turns_mirror_when_legs_swap(bearings in leg_set(), a in 0usize..8, b in 0usize..8) {
        let k = load(&bearings);
        let (i, j) = ((a % bearings.len()) as i32, (b % bearings.len()) as i32);
        if i == j {
            prop_assert_eq!(k.classify_turn(i, j), movement::U_TURN);
        } else {
            prop_assert_eq!(k.classify_turn(j, i), movement::mirror(k.classify_turn(i, j)));
        }
    }

    /// STRAIGHT is symmetric, each leg has at most one STRAIGHT partner, and a different leg
    /// is never a U_TURN. The last two hold for distinct bearings (in tenths); duplicate
    /// bearings are covered by the `duplicate_bearings` known answer.
    #[test]
    fn straight_is_one_mutual_pair_per_leg(bearings in leg_set()) {
        let k = load(&bearings);
        let t = k.legs_tenths();
        let mut sorted = t.to_vec();
        sorted.sort_unstable();
        sorted.dedup();
        prop_assume!(sorted.len() == t.len());
        let n = t.len() as i32;
        for i in 0..n {
            let mut partners = 0;
            for j in 0..n {
                if i == j {
                    continue;
                }
                let c = k.classify_turn(i, j);
                prop_assert_ne!(c, movement::U_TURN, "legs {:?}: {} to {}", t, i, j);
                if c == movement::STRAIGHT {
                    partners += 1;
                    prop_assert_eq!(k.classify_turn(j, i), movement::STRAIGHT);
                }
            }
            prop_assert!(partners <= 1, "legs {:?}: leg {} has {} straight partners", t, i, partners);
        }
    }

    #[test]
    fn leg_for_heading_is_a_loaded_leg_within_45(bearings in leg_set(), h in -1000.0f32..1000.0) {
        let k = load(&bearings);
        let leg = k.leg_for_heading(h);
        if leg >= 0 {
            let b = k.legs_tenths()[leg as usize];
            let h = legs::to_tenths(h as f64).unwrap();
            let target = (h + legs::HALF_TURN_TENTHS) % legs::TENTHS_PER_TURN;
            let off = legs::ang_diff(b, target);
            prop_assert!(off <= legs::MAX_OFF_TENTHS, "leg {} tenths {} off {}", leg, b, off);
        } else {
            prop_assert_eq!(leg, -1);
        }
    }

    #[test]
    fn huge_radius_keeps_every_finite_point(
        pts in prop::collection::vec((-1000.0f32..1000.0, -1000.0f32..1000.0), 0..64),
    ) {
        let mut k = Box::new(Kernel::new());
        let recs: Vec<Record> =
            pts.iter().map(|&(x, y)| Record { x, y, ..Record::ZERO }).collect();
        let bytes: Vec<u8> = recs
            .iter()
            .flat_map(|r| {
                let mut b = Vec::with_capacity(12);
                b.extend_from_slice(&r.x.to_le_bytes());
                b.extend_from_slice(&r.y.to_le_bytes());
                b.extend_from_slice(&[0, 0, 0, 0]);
                b
            })
            .collect();
        k.records_load(&bytes, recs.len() as u32);
        let mut out = vec![0u8; BUF_CAP];
        prop_assert_eq!(k.within_radius(0.0, 0.0, 3000.0, &mut out), recs.len() as u32);
    }

    /// Every export, fed arbitrary buffer bytes and arguments, returns without a panic
    /// (a panic is a trap in the wasm build).
    #[test]
    fn no_export_traps(
        bytes in prop::collection::vec(any::<u8>(), 0..512),
        n in any::<u32>(), small_n in 0u32..80,
        lat in any::<f64>(), lon in any::<f64>(),
        p in any::<(f64, f64, f64, f64)>(),
        heading in any::<f32>(), lane in any::<f32>(), r in any::<f32>(),
        xy in any::<(f32, f32)>(), spacing in any::<f32>(),
        from in any::<i32>(), to in any::<i32>(), turn in any::<u32>(), key in any::<u32>(),
        pts in any::<u32>(),
    ) {
        let _guard = EXPORTS.lock().unwrap_or_else(|e| e.into_inner());
        let buf = sorry_kernel::host_buffer();
        buf[..bytes.len()].copy_from_slice(&bytes);
        prop_assert_eq!(sw_abi_version(), 1);
        prop_assert_eq!(sw_buf_cap() as usize, BUF_CAP);
        sw_set_origin(lat, lon);
        let _ = (sw_to_local_x(lon), sw_to_local_y(lat));
        let _ = sw_bearing(p.0, p.1, p.2, p.3);
        let _ = sw_legs_load(n);
        let _ = sw_legs_load(small_n % (MAX_LEGS as u32 + 1));
        let _ = sw_leg_for_heading(heading);
        let _ = sw_classify_turn(from, to);
        let _ = sw_classify_turn(from & 7, to & 7);
        let _ = sw_snap_movement(from, turn);
        let _ = sw_snap_movement(from & 7, turn & 3);
        let k = sw_movement_key(from, turn);
        let _ = sw_arc_path(from & 7, to & 7, lane, pts);
        let _ = sw_arc_path(from & 7, to & 7, lane % 50.0, pts % 9000);
        let _ = sw_records_load(n);
        let _ = sw_records_load(small_n);
        let _ = sw_within_radius(xy.0, xy.1, r);
        let _ = sw_count_same_movement(key);
        let _ = sw_count_same_movement(k);
        let _ = sw_match_same_movement(key);
        let _ = sw_pile_layout(key, spacing);
        let _ = sw_pile_layout(k, spacing % 20.0);
    }
}

//! Loaded records, the radius filter, same-movement matching and the pile layout.
//!
//! A record is 12 bytes, little-endian, in the scratch buffer:
//! `x f32 | y f32 | from_leg i8 | turn u8 | flags u16`, with x and y in local metres.
//! `from_leg` -1 means the record was not placed on a leg. `turn` above 3 means it is not
//! one of the four turn classes (stopped, backing and so on). Either way it never matches
//! a movement key. `flags` is carried for the caller and not read by this version. The host
//! (`loadRecords` in src/kernel/api.ts) refuses a `from_leg` outside -1 to 31 or a value that
//! would wrap in its byte, and writes every non-turn as the one byte 255.

use core::f64::consts::PI;

use crate::buf::{read_f32, read_u8, read_u16, write_f32, write_u32};
use crate::movement::{KEY_INVALID, LEFT, RIGHT, STRAIGHT, U_TURN, movement_key};

pub const RECORD_BYTES: usize = 12;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Record {
    pub x: f32,
    pub y: f32,
    pub from_leg: i8,
    pub turn: u8,
    pub flags: u16,
}

impl Record {
    pub const ZERO: Record = Record { x: 0.0, y: 0.0, from_leg: 0, turn: 0, flags: 0 };

    pub fn read(b: &[u8], index: usize) -> Record {
        let o = index * RECORD_BYTES;
        Record {
            x: read_f32(b, o),
            y: read_f32(b, o + 4),
            from_leg: read_u8(b, o + 8) as i8,
            turn: read_u8(b, o + 9),
            flags: read_u16(b, o + 10),
        }
    }

    /// The record's movement key, or KEY_INVALID when it was not placed or not a turn.
    pub fn key(&self) -> u32 {
        movement_key(self.from_leg as i32, self.turn as u32)
    }
}

/// Number of records whose movement key equals `key`. KEY_INVALID matches nothing.
pub fn count_same_movement(records: &[Record], key: u32) -> u32 {
    if key == KEY_INVALID {
        return 0;
    }
    records.iter().filter(|r| r.key() == key).count() as u32
}

/// Writes the u32 index of every record matching `key` into `out`, in load order.
/// Returns the number written.
pub fn match_same_movement(records: &[Record], key: u32, out: &mut [u8]) -> u32 {
    if key == KEY_INVALID {
        return 0;
    }
    write_indices(records, out, |r| r.key() == key)
}

/// Writes the u32 index of every record within `r_m` metres of (x, y), boundary included,
/// into `out`. Returns the number written. A negative or non-finite radius keeps nothing.
pub fn within_radius(records: &[Record], x: f32, y: f32, r_m: f32, out: &mut [u8]) -> u32 {
    if !(r_m >= 0.0 && r_m.is_finite() && x.is_finite() && y.is_finite()) {
        return 0;
    }
    let (cx, cy, r) = (x as f64, y as f64, r_m as f64);
    let r2 = r * r;
    write_indices(records, out, |rec| {
        let dx = rec.x as f64 - cx;
        let dy = rec.y as f64 - cy;
        // Squared distances in f64 are exact for f32 inputs in a corner-sized range.
        dx * dx + dy * dy <= r2
    })
}

fn write_indices(records: &[Record], out: &mut [u8], keep: impl Fn(&Record) -> bool) -> u32 {
    let mut n: u32 = 0;
    for (i, rec) in records.iter().enumerate() {
        if keep(rec) {
            if !write_u32(out, n as usize * 4, i as u32) {
                break;
            }
            n += 1;
        }
    }
    n
}

/// Columns in a pile, across the approach leg.
pub const PILE_COLUMNS: u32 = 5;
/// The first pile row sits this many spacings out from the corner centre.
pub const PILE_FIRST_ROW: f64 = 2.0;
/// Largest accepted pile spacing, in metres.
pub const PILE_MAX_SPACING_M: f32 = 20.0;

/// Which band across the approach leg a turn's pile uses, in pile widths, positive to the
/// right of inbound travel. Separate bands keep the four piles of one leg apart.
fn pile_band(turn: u32) -> f64 {
    match turn {
        RIGHT => 1.0,
        STRAIGHT => 0.0,
        LEFT => -1.0,
        U_TURN => -2.0,
        _ => 0.0,
    }
}

/// Lays out the records matching `key` as a grid on the key's approach leg and writes one
/// (x, y) f32 pair per record into `out`, in load order. Returns the number written.
///
/// Record k sits in row `k / 5` and column `k % 5`. Rows run outward along the leg from
/// `PILE_FIRST_ROW` spacings; columns are centred on the turn's band, one band per turn
/// (`pile_band`), each band `PILE_COLUMNS + 1` spacings wide.
///
/// Returns 0 for an invalid key, a leg that is not loaded, or a spacing that is not in
/// (0, `PILE_MAX_SPACING_M`].
pub fn pile_layout(
    legs: &[f64],
    records: &[Record],
    key: u32,
    spacing_m: f32,
    out: &mut [u8],
) -> u32 {
    if key == KEY_INVALID || !(spacing_m > 0.0 && spacing_m <= PILE_MAX_SPACING_M) {
        return 0;
    }
    let (from, turn) = ((key >> 8) as usize, key & 0xff);
    let Some(&bearing) = legs.get(from) else {
        return 0;
    };
    if movement_key(from as i32, turn) != key {
        return 0;
    }
    let spacing = spacing_m as f64;
    let rad = bearing * (PI / 180.0);
    let (sin_b, cos_b) = (libm::sin(rad), libm::cos(rad));
    // Outward along the leg, and to the right of someone travelling inward on it.
    let outward = (sin_b, cos_b);
    let right_in = (-cos_b, sin_b);
    let band_centre = pile_band(turn) * (PILE_COLUMNS as f64 + 1.0) * spacing;
    let half_width = (PILE_COLUMNS as f64 - 1.0) / 2.0;

    let mut n: u32 = 0;
    for _ in records.iter().filter(|r| r.key() == key) {
        let row = (n / PILE_COLUMNS) as f64;
        let col = (n % PILE_COLUMNS) as f64;
        let along = (PILE_FIRST_ROW + row) * spacing;
        let across = band_centre + (col - half_width) * spacing;
        let px = outward.0 * along + right_in.0 * across;
        let py = outward.1 * along + right_in.1 * across;
        let o = n as usize * 8;
        if !(write_f32(out, o, px as f32) && write_f32(out, o + 4, py as f32)) {
            break;
        }
        n += 1;
    }
    n
}

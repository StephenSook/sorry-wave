//! Sorry Wave geometry kernel.
//!
//! `no_std`, no allocator, zero wasm imports. One static 64 KiB scratch buffer carries
//! inputs and outputs: the host writes into it at `sw_buf_ptr()` and reads results back.
//! Every export is a plain `extern "C"` function, so the same `.wasm` file runs in the
//! browser and inside a Convex function with `WebAssembly.instantiate(module, {})`.
//!
//! The logic lives on [`Kernel`] so host tests can drive it without the globals. The
//! exports at the bottom are thin wrappers over one global `Kernel` and the buffer.
//!
//! No export can trap: out-of-range input returns a documented sentinel (-1, 0, 255 or
//! `u32::MAX`) or NaN, never a panic.
#![no_std]

// Host builds (tests) link std only for its panic handler and test harness. The code
// itself is written against `core` everywhere, so the host tests check the same source
// the wasm file is built from.
#[cfg(not(target_arch = "wasm32"))]
extern crate std;

pub mod arc;
pub mod buf;
pub mod legs;
pub mod matching;
pub mod movement;
pub mod project;

use core::cell::UnsafeCell;

pub use matching::{RECORD_BYTES, Record};
pub use movement::{KEY_INVALID, LEFT, RIGHT, STRAIGHT, TURN_INVALID, U_TURN};
pub use project::Origin;

/// Bumped on any change to an export's signature or meaning.
pub const ABI_VERSION: u32 = 1;
/// Scratch buffer size in bytes.
pub const BUF_CAP: usize = 64 * 1024;
/// Most legs one corner can load.
pub const MAX_LEGS: usize = 32;
/// Most records one load can hold: as many as fit in the buffer.
pub const MAX_RECORDS: usize = BUF_CAP / RECORD_BYTES;

/// Corner state: origin, legs and loaded records. All-zero is the valid empty state, so
/// the global lives in zero-initialised memory and adds nothing to the wasm file.
pub struct Kernel {
    origin: Origin,
    /// Outward bearings in [0, 360), widened to f64 when loaded. Arc drawing uses these.
    legs: [f64; MAX_LEGS],
    /// The same bearings in integer tenths of a degree. Placement, classification and
    /// snapping use these (see `legs`).
    legs_tenths: [i32; MAX_LEGS],
    n_legs: usize,
    records: [Record; MAX_RECORDS],
    n_records: usize,
}

impl Default for Kernel {
    fn default() -> Self {
        Self::new()
    }
}

impl Kernel {
    pub const fn new() -> Kernel {
        Kernel {
            origin: Origin::UNSET,
            legs: [0.0; MAX_LEGS],
            legs_tenths: [0; MAX_LEGS],
            n_legs: 0,
            records: [Record::ZERO; MAX_RECORDS],
            n_records: 0,
        }
    }

    pub fn legs(&self) -> &[f64] {
        self.legs.get(..self.n_legs).unwrap_or(&[])
    }

    pub fn legs_tenths(&self) -> &[i32] {
        self.legs_tenths.get(..self.n_legs).unwrap_or(&[])
    }

    pub fn records(&self) -> &[Record] {
        self.records.get(..self.n_records).unwrap_or(&[])
    }

    pub fn set_origin(&mut self, lat0: f64, lon0: f64) {
        self.origin = Origin::new(lat0, lon0);
    }

    pub fn to_local_x(&self, lon: f64) -> f64 {
        self.origin.to_local_x(lon)
    }

    pub fn to_local_y(&self, lat: f64) -> f64 {
        self.origin.to_local_y(lat)
    }

    /// Reads `n` f32 outward bearings from `input` and keeps them as f64, wrapped into
    /// [0, 360), and as integer tenths ([`legs::to_tenths`]).
    /// Returns `n`, or -1 (keeping the old legs) when `n > MAX_LEGS` or any bearing is
    /// not finite.
    pub fn legs_load(&mut self, input: &[u8], n: u32) -> i32 {
        let n = n as usize;
        if n > MAX_LEGS {
            return -1;
        }
        let mut next = [0.0f64; MAX_LEGS];
        let mut next_tenths = [0i32; MAX_LEGS];
        for i in 0..n {
            let raw = buf::read_f32(input, i * 4) as f64;
            let Some(t) = legs::to_tenths(raw) else {
                return -1;
            };
            next[i] = legs::norm360(raw);
            next_tenths[i] = t;
        }
        self.legs = next;
        self.legs_tenths = next_tenths;
        self.n_legs = n;
        n as i32
    }

    pub fn leg_for_heading(&self, heading_deg: f32) -> i32 {
        legs::leg_for_heading(self.legs_tenths(), heading_deg as f64)
    }

    pub fn classify_turn(&self, from: i32, to: i32) -> u32 {
        movement::classify_turn(self.legs_tenths(), from, to)
    }

    pub fn snap_movement(&self, from: i32, turn: u32) -> i32 {
        movement::snap_movement(self.legs_tenths(), from, turn)
    }

    pub fn arc_path(&self, from: i32, to: i32, lane_offset_m: f32, n_pts: u32, out: &mut [u8]) -> u32 {
        arc::arc_path(self.legs(), from, to, lane_offset_m, n_pts, out)
    }

    /// Reads `n` 12-byte records from `input`. Returns `n`, or -1 (keeping the old
    /// records) when `n > MAX_RECORDS`.
    pub fn records_load(&mut self, input: &[u8], n: u32) -> i32 {
        let n = n as usize;
        if n > MAX_RECORDS {
            return -1;
        }
        for (i, slot) in self.records.iter_mut().take(n).enumerate() {
            *slot = Record::read(input, i);
        }
        self.n_records = n;
        n as i32
    }

    pub fn within_radius(&self, x: f32, y: f32, r_m: f32, out: &mut [u8]) -> u32 {
        matching::within_radius(self.records(), x, y, r_m, out)
    }

    pub fn count_same_movement(&self, key: u32) -> u32 {
        matching::count_same_movement(self.records(), key)
    }

    pub fn match_same_movement(&self, key: u32, out: &mut [u8]) -> u32 {
        matching::match_same_movement(self.records(), key, out)
    }

    pub fn pile_layout(&self, key: u32, spacing_m: f32, out: &mut [u8]) -> u32 {
        matching::pile_layout(self.legs(), self.records(), key, spacing_m, out)
    }
}

// ---------------------------------------------------------------------------------------
// Globals and the wasm exports.

#[repr(C, align(8))]
struct Buffer([u8; BUF_CAP]);

struct Global<T>(UnsafeCell<T>);

// SAFETY: wasm32-unknown-unknown runs one thread, and no export calls another export, so
// at most one reference to each global is live at a time. Host tests that call the
// exports serialise them behind a mutex.
unsafe impl<T> Sync for Global<T> {}

static BUFFER: Global<Buffer> = Global(UnsafeCell::new(Buffer([0; BUF_CAP])));
static KERNEL: Global<Kernel> = Global(UnsafeCell::new(Kernel::new()));

fn buffer() -> &'static mut [u8; BUF_CAP] {
    // SAFETY: see `Global`.
    unsafe { &mut (*BUFFER.0.get()).0 }
}

fn kernel() -> &'static mut Kernel {
    // SAFETY: see `Global`.
    unsafe { &mut *KERNEL.0.get() }
}

/// Host-only test hook: the scratch buffer the exports read and write. Callers must
/// serialise access (the host tests hold a mutex). Not compiled into the wasm file.
#[cfg(not(target_arch = "wasm32"))]
pub fn host_buffer() -> &'static mut [u8; BUF_CAP] {
    buffer()
}

/// ABI version of this kernel: 1.
#[unsafe(no_mangle)]
pub extern "C" fn sw_abi_version() -> u32 {
    ABI_VERSION
}

/// Byte offset of the scratch buffer in linear memory.
#[unsafe(no_mangle)]
pub extern "C" fn sw_buf_ptr() -> u32 {
    buffer().as_ptr() as usize as u32
}

/// Size of the scratch buffer in bytes: 65536.
#[unsafe(no_mangle)]
pub extern "C" fn sw_buf_cap() -> u32 {
    BUF_CAP as u32
}

/// Sets the corner origin used by `sw_to_local_x` and `sw_to_local_y`.
#[unsafe(no_mangle)]
pub extern "C" fn sw_set_origin(lat0: f64, lon0: f64) {
    kernel().set_origin(lat0, lon0);
}

/// `(lon - lon0) * cos(lat0) * 111320`, in metres, with `lon - lon0` wrapped into
/// [-180, 180). NaN when the origin or `lon` is not finite.
#[unsafe(no_mangle)]
pub extern "C" fn sw_to_local_x(lon: f64) -> f64 {
    kernel().to_local_x(lon)
}

/// `(lat - lat0) * 110540`, in metres. NaN when the origin or `lat` is not finite.
#[unsafe(no_mangle)]
pub extern "C" fn sw_to_local_y(lat: f64) -> f64 {
    kernel().to_local_y(lat)
}

/// Compass bearing between two local points: degrees, 0 north, clockwise, in [0, 360).
#[unsafe(no_mangle)]
pub extern "C" fn sw_bearing(x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    project::bearing(x0, y0, x1, y1)
}

/// Loads `n` f32 leg bearings from the buffer. Returns `n` or -1.
#[unsafe(no_mangle)]
pub extern "C" fn sw_legs_load(n: u32) -> i32 {
    kernel().legs_load(buffer(), n)
}

/// Approach leg for a travel heading, or -1 when unplaced.
#[unsafe(no_mangle)]
pub extern "C" fn sw_leg_for_heading(heading_deg: f32) -> i32 {
    kernel().leg_for_heading(heading_deg)
}

/// 0 STRAIGHT, 1 LEFT, 2 RIGHT, 3 U_TURN, or 255 for an out-of-range leg.
#[unsafe(no_mangle)]
pub extern "C" fn sw_classify_turn(from_leg: i32, to_leg: i32) -> u32 {
    kernel().classify_turn(from_leg, to_leg)
}

/// Exit leg for a turn from `from_leg`, or -1 when the corner has no such exit.
#[unsafe(no_mangle)]
pub extern "C" fn sw_snap_movement(from_leg: i32, turn: u32) -> i32 {
    kernel().snap_movement(from_leg, turn)
}

/// `from_leg << 8 | turn`, or `u32::MAX` when it cannot form a key.
#[unsafe(no_mangle)]
pub extern "C" fn sw_movement_key(from_leg: i32, turn: u32) -> u32 {
    movement::movement_key(from_leg, turn)
}

/// Writes `n_pts` (x, y) f32 pairs of the arrow path into the buffer. Returns the count.
#[unsafe(no_mangle)]
pub extern "C" fn sw_arc_path(from_leg: i32, to_leg: i32, lane_offset_m: f32, n_pts: u32) -> u32 {
    kernel().arc_path(from_leg, to_leg, lane_offset_m, n_pts, buffer())
}

/// Loads `n` 12-byte records from the buffer. Returns `n` or -1.
#[unsafe(no_mangle)]
pub extern "C" fn sw_records_load(n: u32) -> i32 {
    kernel().records_load(buffer(), n)
}

/// Writes the u32 indices of records within `r_m` of (x, y) into the buffer. Returns the
/// count.
#[unsafe(no_mangle)]
pub extern "C" fn sw_within_radius(x: f32, y: f32, r_m: f32) -> u32 {
    kernel().within_radius(x, y, r_m, buffer())
}

/// Number of loaded records with this movement key.
#[unsafe(no_mangle)]
pub extern "C" fn sw_count_same_movement(key: u32) -> u32 {
    kernel().count_same_movement(key)
}

/// Writes the u32 indices of records with this movement key into the buffer. Returns the
/// count.
#[unsafe(no_mangle)]
pub extern "C" fn sw_match_same_movement(key: u32) -> u32 {
    kernel().match_same_movement(key, buffer())
}

/// Writes one (x, y) f32 pile position per matching record into the buffer. Returns the
/// count.
#[unsafe(no_mangle)]
pub extern "C" fn sw_pile_layout(key: u32, spacing_m: f32) -> u32 {
    kernel().pile_layout(key, spacing_m, buffer())
}

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

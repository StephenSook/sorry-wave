//! Local-metre projection around a corner origin.
//!
//! `x = dLon * cos(lat0) * 111320` and `y = dLat * 110540`, in metres, x east and y north,
//! with `dLon` wrapped into [-180, 180).
//! An equirectangular approximation: good to well under a metre inside a 40 m corner.

use core::f64::consts::PI;

/// Metres per degree of longitude at the equator.
pub const M_PER_DEG_LON_EQUATOR: f64 = 111_320.0;
/// Metres per degree of latitude.
pub const M_PER_DEG_LAT: f64 = 110_540.0;

/// The corner origin. The all-zero value means "not set": origin (0, 0), cos(lat0) = 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Origin {
    lat0: f64,
    lon0: f64,
    cos_lat0: f64,
    set: bool,
    /// True when either origin coordinate is not finite. Stored as "bad" rather than
    /// "valid" so the all-zero value stays the valid unset origin.
    bad: bool,
}

impl Origin {
    pub const UNSET: Origin =
        Origin { lat0: 0.0, lon0: 0.0, cos_lat0: 0.0, set: false, bad: false };

    /// Sets the origin. Non-finite input is kept, and every later projection, x and y
    /// alike, returns NaN.
    pub fn new(lat0: f64, lon0: f64) -> Origin {
        Origin {
            lat0,
            lon0,
            cos_lat0: libm::cos(lat0 * (PI / 180.0)),
            set: true,
            bad: !(lat0.is_finite() && lon0.is_finite()),
        }
    }

    fn cos_lat0(&self) -> f64 {
        if self.set { self.cos_lat0 } else { 1.0 }
    }

    /// Longitude to local x in metres (east positive). The longitude difference is wrapped
    /// into [-180, 180) first, so points across the date line stay close. NaN when the origin
    /// or `lon` is not finite.
    pub fn to_local_x(&self, lon: f64) -> f64 {
        if self.bad || !lon.is_finite() {
            return f64::NAN;
        }
        wrap_lon_diff(lon - self.lon0) * self.cos_lat0() * M_PER_DEG_LON_EQUATOR
    }

    /// Latitude to local y in metres (north positive). NaN when the origin or `lat` is not
    /// finite.
    pub fn to_local_y(&self, lat: f64) -> f64 {
        if self.bad || !lat.is_finite() {
            return f64::NAN;
        }
        (lat - self.lat0) * M_PER_DEG_LAT
    }
}

/// Wraps a finite longitude difference in degrees into [-180, 180).
///
/// `fmod` is exact and keeps the sign, so `r` is in (-360, 360). The one correction step is
/// also exact (Sterbenz: `r` and 360 are within a factor of two), so no rounding can push the
/// result onto 180.
pub fn wrap_lon_diff(d: f64) -> f64 {
    let r = libm::fmod(d, 360.0);
    if r >= 180.0 {
        r - 360.0
    } else if r < -180.0 {
        r + 360.0
    } else {
        r
    }
}

/// Compass bearing from (x0, y0) to (x1, y1) in local metres: degrees, 0 is north,
/// clockwise, always in [0, 360) for finite input. Non-finite input returns NaN.
/// Two equal points return 0.
pub fn bearing(x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    if !(x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite()) {
        return f64::NAN;
    }
    // Equal points (and 0.0 against -0.0, which compare equal) are 0 by definition. Without
    // this, atan2(+0, -0) is pi and the answer would be 180.
    if x0 == x1 && y0 == y1 {
        return 0.0;
    }
    // atan2(dx, dy) measures from north towards east, which is the compass convention.
    let deg = libm::atan2(x1 - x0, y1 - y0) * (180.0 / PI);
    let deg = if deg < 0.0 { deg + 360.0 } else { deg };
    // deg + 360 can round up to exactly 360 for a tiny negative angle.
    if deg >= 360.0 { 0.0 } else { deg + 0.0 }
}

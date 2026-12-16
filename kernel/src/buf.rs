//! Little-endian reads and writes on the scratch buffer. None of these can panic: an
//! out-of-range offset reads as zero or reports `false`.

pub fn read_f32(b: &[u8], off: usize) -> f32 {
    match off.checked_add(4).and_then(|end| b.get(off..end)) {
        Some(&[a, b1, c, d]) => f32::from_le_bytes([a, b1, c, d]),
        _ => 0.0,
    }
}

pub fn read_u16(b: &[u8], off: usize) -> u16 {
    match off.checked_add(2).and_then(|end| b.get(off..end)) {
        Some(&[a, b1]) => u16::from_le_bytes([a, b1]),
        _ => 0,
    }
}

pub fn read_u8(b: &[u8], off: usize) -> u8 {
    b.get(off).copied().unwrap_or(0)
}

fn write4(b: &mut [u8], off: usize, bytes: [u8; 4]) -> bool {
    match off.checked_add(4).and_then(|end| b.get_mut(off..end)) {
        Some([a, b1, c, d]) => {
            *a = bytes[0];
            *b1 = bytes[1];
            *c = bytes[2];
            *d = bytes[3];
            true
        }
        _ => false,
    }
}

pub fn write_f32(b: &mut [u8], off: usize, v: f32) -> bool {
    write4(b, off, v.to_le_bytes())
}

pub fn write_u32(b: &mut [u8], off: usize, v: u32) -> bool {
    write4(b, off, v.to_le_bytes())
}

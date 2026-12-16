const STRIDE = 12;

export function isSoftwareRenderer(name: string) {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** Local meters, east, north and height above median ground. Keep z intact until drawing. */
export function parseLidar(buf: ArrayBuffer) {
  if (buf.byteLength % STRIDE) throw new RangeError("Incomplete lidar record");
  const data = new DataView(buf);
  const count = buf.byteLength / STRIDE;
  const positions = new Float32Array(count * 3);
  const classes = new Uint8Array(count);
  const intensities = new Uint16Array(count);
  const colors = new Uint8Array(count * 3);
  let peak = 1;
  for (let i = 0; i < count; i++) {
    const offset = i * STRIDE;
    positions[3 * i] = data.getInt16(offset, true) / 10;
    positions[3 * i + 1] = data.getInt16(offset + 2, true) / 10;
    positions[3 * i + 2] = data.getInt16(offset + 4, true) / 10;
    classes[i] = data.getUint8(offset + 6);
    intensities[i] = data.getUint16(offset + 10, true);
    if (classes[i] === 2) peak = Math.max(peak, intensities[i]);
  }

  // The scans have no RGB. Ground returns span different ranges in each survey.
  for (let i = 0; i < count; i++) {
    const k = 3 * i;
    const kind = classes[i];
    if (kind === 2) {
      const gray = 28 + 112 * (intensities[i] / peak);
      colors[k] = colors[k + 1] = colors[k + 2] = gray;
    } else if (kind >= 3 && kind <= 5) {
      colors[k] = 44;
      colors[k + 1] = 72 + 3 * Math.min(16, Math.max(0, positions[k + 2]));
      colors[k + 2] = 68;
    } else if (kind === 6) {
      colors[k] = 63;
      colors[k + 1] = 78;
      colors[k + 2] = 98;
    } else {
      colors[k] = colors[k + 1] = colors[k + 2] = 72;
    }
  }
  return { positions, classes, intensities, colors };
}

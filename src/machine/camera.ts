import { Vector3, type OrthographicCamera } from "three";
import { HEIGHT } from "./glyphs";

// Orthographic projection keeps a metre on the floor the same size in every year.
// Fit the complete 40 m disc and both ends of the time axis into the available panel.
export function fit(
  camera: OrthographicCamera,
  width: number,
  height: number,
  tilt: number,
  target?: Vector3,
  pan = 0,
) {
  const polar = (tilt * 58 * Math.PI) / 180,
    azimuth = (-tilt * Math.PI) / 6;
  const s = Math.sin(polar),
    c = Math.cos(polar),
    x = Math.sin(azimuth),
    y = -Math.cos(azimuth);
  camera.position.set(200 * s * x, 200 * s * y, HEIGHT / 2 + 200 * c);
  camera.up.set(-x * c, -y * c, s);
  camera.lookAt(0, 0, HEIGHT / 2);
  camera.updateMatrixWorld();
  const span = 86 * c + HEIGHT * s;
  let lo = 0,
    hi = Math.max(width, height) / 80;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (mid * 86 <= width * 0.94 && mid * span <= height * 0.9) lo = mid;
    else hi = mid;
  }
  camera.zoom = lo;
  camera.left = -width / 2;
  camera.right = width / 2;
  camera.top = height / 2;
  camera.bottom = -height / 2;
  camera.updateProjectionMatrix();
  if (target && pan) {
    const p = target.clone().project(camera);
    const overflow = (n: number) => (Math.abs(n) > 0.7 ? n - Math.sign(n) * 0.69 : 0);
    camera.translateX((overflow(p.x) * width * pan) / (2 * lo));
    camera.translateY((overflow(p.y) * height * pan) / (2 * lo));
    camera.updateMatrixWorld();
  }
  return HEIGHT * s * lo;
}

import { Vector3, type OrthographicCamera } from "three";
import { HEIGHT } from "./glyphs";

export const TILT = (58 * Math.PI) / 180;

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
  // Tilt from the south so east stays right and north stays up throughout.
  const polar = tilt * TILT;
  const s = Math.sin(polar),
    c = Math.cos(polar);
  camera.position.set(0, -200 * s, HEIGHT / 2 + 200 * c);
  camera.up.set(0, c, s);
  camera.lookAt(0, 0, HEIGHT / 2);
  camera.updateMatrixWorld();
  const span = 86 * c + HEIGHT * s;
  const zoom = Math.min((width * 0.96) / 86, (height * 0.95) / span);
  camera.zoom = zoom;
  camera.left = -width / 2;
  camera.right = width / 2;
  camera.top = height / 2;
  camera.bottom = -height / 2;
  camera.updateProjectionMatrix();
  if (target && pan) {
    const p = target.clone().project(camera);
    const overflow = (n: number) => (Math.abs(n) > 0.7 ? n - Math.sign(n) * 0.69 : 0);
    camera.translateX((overflow(p.x) * width * pan) / (2 * zoom));
    camera.translateY((overflow(p.y) * height * pan) / (2 * zoom));
    camera.updateMatrixWorld();
  }
  return HEIGHT * s * zoom;
}

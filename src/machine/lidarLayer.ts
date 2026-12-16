import { BufferAttribute, BufferGeometry, Points, ShaderMaterial } from "three";
import { parseLidar } from "./lidar";
import vertexShader from "./shaders/lidar.vert.glsl?raw";
import fragmentShader from "./shaders/lidar.frag.glsl?raw";

type Scale = { uZoom: { value: number }; uPixelRatio: { value: number } };

export function lidarLayer(buf: ArrayBuffer, radius: number, { uZoom, uPixelRatio }: Scale) {
  const { positions, colors } = parseLidar(buf);
  // Compact in place. Roads and points both use one scene unit per meter east and north.
  let end = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    if (x * x + y * y > radius * radius) continue;
    positions[end] = x;
    positions[end + 1] = y;
    // Keep even the tallest returns between the road texture (-0.3) and year zero.
    positions[end + 2] = -0.2 + Math.max(-0.05, Math.min(0.15, positions[i + 2] * 0.01));
    if (end !== i) colors.copyWithin(end, i, i + 3);
    end += 3;
  }
  if (!end) return;

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions.subarray(0, end), 3));
  geometry.setAttribute("color", new BufferAttribute(colors.subarray(0, end), 3, true));
  const points = new Points(
    geometry,
    new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { uZoom, uPixelRatio },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    }),
  );
  points.renderOrder = -1;
  return points;
}

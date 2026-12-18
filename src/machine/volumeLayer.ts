import {
  BackSide,
  BoxGeometry,
  Color,
  Data3DTexture,
  LinearFilter,
  Mesh,
  RedFormat,
  ShaderMaterial,
  Vector3,
} from "three";
import { HEIGHT, type Glyph } from "./glyphs";
import { densityGrid, VOLUME_SIZE } from "./volume";
import vertexShader from "./shaders/volume.vert.glsl?raw";
import fragmentShader from "./shaders/volume.frag.glsl?raw";

export function volumeLayer(
  rows: readonly Glyph[],
  radius: number,
  uCut: { value: number },
  gold: number,
) {
  const data = densityGrid(rows, radius);
  if (!data) return;

  const { nx, ny, nz } = VOLUME_SIZE;
  const texture = new Data3DTexture(data, nx, ny, nz);
  texture.format = RedFormat;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;

  const size = new Vector3(2 * radius, 2 * radius, HEIGHT);
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uDensity: { value: texture },
      uGold: { value: new Color(gold) },
      uSize: { value: size },
      uCut,
    },
    side: BackSide,
    transparent: true,
    depthWrite: false,
  });
  material.addEventListener("dispose", () => texture.dispose());
  const mesh = new Mesh(new BoxGeometry(size.x, size.y, size.z), material);
  mesh.position.z = HEIGHT / 2;
  mesh.renderOrder = -2;
  return mesh;
}
export type VolumeMesh = NonNullable<ReturnType<typeof volumeLayer>>;

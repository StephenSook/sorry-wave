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
import { densityScale, VOLUME_SIZE } from "./volume";
import vertexShader from "./shaders/volume.vert.glsl?raw";
import fragmentShader from "./shaders/volume.frag.glsl?raw";

export function volumeLayer(
  rows: readonly Glyph[],
  radius: number,
  uCut: { value: number },
  gold: number,
) {
  const through = densityScale(rows, radius);
  if (!through) return;

  const { nx, ny, nz } = VOLUME_SIZE;
  let shownCut = uCut.value;
  const data = through(shownCut);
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
  // The shader stops each ray at the date plane, but the texture must also hold only the
  // records up to that date. Rebuild it before a draw whenever the date has moved.
  mesh.onBeforeRender = () => {
    if (uCut.value === shownCut) return;
    shownCut = uCut.value;
    data.set(through(shownCut));
    texture.needsUpdate = true;
  };
  return mesh;
}
export type VolumeMesh = NonNullable<ReturnType<typeof volumeLayer>>;

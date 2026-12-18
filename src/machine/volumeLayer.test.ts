import { BackSide, BoxGeometry, Data3DTexture, LinearFilter, RedFormat } from "three";
import { expect, it } from "vitest";
import { HEIGHT, type Glyph } from "./glyphs";
import { volumeLayer } from "./volumeLayer";

const dot: Glyph = { id: "a", kind: "dot", x: 0, y: 0, z: 10, occurredAt: 0 };

it("covers the time box with a transparent, date-clipped 3D texture beneath the scan", () => {
  const uCut = { value: HEIGHT };
  const mesh = volumeLayer([dot, dot, dot], 30, uCut, 0xffd21f)!;
  expect(mesh.geometry).toBeInstanceOf(BoxGeometry);
  expect(mesh.geometry.parameters).toMatchObject({ width: 60, height: 60, depth: HEIGHT });
  expect(mesh.position.toArray()).toEqual([0, 0, HEIGHT / 2]);
  expect(mesh.renderOrder).toBe(-2);
  const { material } = mesh;
  expect(material).toMatchObject({ side: BackSide, transparent: true, depthWrite: false });
  expect(material.uniforms.uCut).toBe(uCut);
  expect(material.uniforms.uGold.value.getHex()).toBe(0xffd21f);
  const texture = material.uniforms.uDensity.value;
  expect(texture).toBeInstanceOf(Data3DTexture);
  expect(texture.image).toMatchObject({ width: 32, height: 32, depth: 48 });
  expect(texture.image.data).toContain(255);
  expect(texture.format).toBe(RedFormat);
  expect(texture.minFilter).toBe(LinearFilter);
  expect(texture.magFilter).toBe(LinearFilter);
  expect(texture.version).toBeGreaterThan(0);
  mesh.geometry.dispose();
  material.dispose();
});

it("rebuilds the texture from the records through the date each time the date moves", () => {
  const late = [dot, dot, dot].map((g) => ({ ...g, x: 20, y: 20, z: 70 }));
  const uCut = { value: 20 };
  const mesh = volumeLayer([dot, dot, dot, ...late], 30, uCut, 0xffd21f)!;
  const texture = mesh.material.uniforms.uDensity.value;
  const data = texture.image.data as Uint8Array;
  const lateVoxel = 26 + 32 * (26 + 32 * 40);
  const earlyVoxel = 16 + 32 * (16 + 32 * 5);
  const draw = () => (mesh.onBeforeRender as () => void)();
  // Built at the current date: the later records are not in it.
  expect(data[lateVoxel]).toBe(0);
  expect(data[earlyVoxel]).toBe(255);
  const version = texture.version;
  draw();
  expect(texture.version).toBe(version);
  uCut.value = HEIGHT;
  draw();
  expect(texture.version).toBe(version + 1);
  expect(data[lateVoxel]).toBeGreaterThan(0);
  uCut.value = 20;
  draw();
  expect(data[lateVoxel]).toBe(0);
  expect(data[earlyVoxel]).toBe(255);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

it("omits the box when the grid has too few records", () => {
  expect(volumeLayer([dot, dot], 30, { value: HEIGHT }, 0xffd21f)).toBeUndefined();
});

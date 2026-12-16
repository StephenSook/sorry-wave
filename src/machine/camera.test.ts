import { OrthographicCamera, Vector3 } from "three";
import { it, expect } from "vitest";
import { fit } from "./camera";
import { HEIGHT } from "./glyphs";

it("uses the taller view while leaving space at both edges", () => {
  const camera = new OrthographicCamera();
  fit(camera, 640, 624, 1);
  const angle = (58 * Math.PI) / 180;
  const span = 86 * Math.cos(angle) + HEIGHT * Math.sin(angle);
  expect((camera.zoom * span) / 624).toBeCloseTo(0.95);
  fit(camera, 260, 624, 1);
  expect((camera.zoom * 86) / 260).toBeCloseTo(0.96);
});

it.each([
  [328, 430],
  [960, 490],
  [460, 490],
])("fits both ends at %i x %i and pans only outside the middle 70 percent", (width, height) => {
  const camera = new OrthographicCamera();
  const project = (p: Vector3) => p.clone().project(camera);
  for (const tilt of [0, 0.5, 1]) {
    fit(camera, width, height, tilt);
    const north = project(new Vector3(0, 40, 0));
    expect(north.x).toBeCloseTo(0);
    expect(north.y).toBeGreaterThan(project(new Vector3(0, 0, 0)).y);
    for (const z of [0, HEIGHT]) {
      for (let i = 0; i < 64; i++) {
        const p = project(new Vector3(40 * Math.cos(i), 40 * Math.sin(i), z));
        expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1);
      }
    }
  }
  const center = new Vector3(0, 0, HEIGHT / 2);
  const before = project(center);
  fit(camera, width, height, 1, center, 1);
  expect(project(center)).toEqual(before);
  const edge = new Vector3(20, 34, HEIGHT);
  fit(camera, width, height, 1, edge, 1);
  const after = project(edge);
  expect(Math.max(Math.abs(after.x), Math.abs(after.y))).toBeLessThanOrEqual(0.7);
});

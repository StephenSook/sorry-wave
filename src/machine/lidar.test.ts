import { expect, it } from "vitest";
import { isSoftwareRenderer, parseLidar } from "./lidar";

it.each([
  [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    true,
  ],
  ["llvmpipe (LLVM 15.0.7, 256 bits)", true],
  ["softpipe", true],
  ["Software Rasterizer", true],
  ["Microsoft Basic Render Driver", true],
  ["Apple M5 Pro", false],
  ["ANGLE (ARM, Mali-G715, OpenGL ES 3.2)", false],
  ["Adreno (TM) 750", false],
])("classifies the renderer %s", (name, software) => {
  expect(isSoftwareRenderer(name)).toBe(software);
});

it("reads signed decimeters, class and unsigned intensity across record boundaries", () => {
  const buf = new ArrayBuffer(24);
  const view = new DataView(buf);
  view.setInt16(0, -125, true);
  view.setInt16(2, 270, true);
  view.setInt16(4, -15, true);
  view.setUint8(6, 2);
  view.setUint8(9, 255);
  view.setUint16(10, 0xf123, true);
  view.setInt16(12, 55, true);
  view.setInt16(14, -90, true);
  view.setInt16(16, 205, true);
  view.setUint8(18, 5);
  view.setUint16(22, 513, true);

  const scan = parseLidar(buf);
  expect(scan.positions).toEqual(new Float32Array([-12.5, 27, -1.5, 5.5, -9, 20.5]));
  expect(scan.classes).toEqual(new Uint8Array([2, 5]));
  expect(scan.intensities).toEqual(new Uint16Array([0xf123, 513]));
  expect(scan.colors).toHaveLength(6);
  expect(scan.colors[0]).toBe(scan.colors[1]);
  expect(scan.colors[4]).toBeGreaterThan(scan.colors[3]);
});

it("shades ground by the scan's intensity range and vegetation by height", () => {
  const buf = new ArrayBuffer(48);
  const view = new DataView(buf);
  view.setUint8(6, 2);
  view.setUint8(18, 2);
  view.setUint16(22, 160, true);
  view.setUint8(30, 3);
  view.setUint8(42, 3);
  view.setInt16(40, 80, true);
  const { colors } = parseLidar(buf);
  expect(colors[3]).toBeGreaterThan(colors[0]);
  expect(colors[10]).toBeGreaterThan(colors[7]);
});

it("rejects a trailing partial record", () => {
  expect(() => parseLidar(new ArrayBuffer(23))).toThrow(RangeError);
});

it("accepts an empty scan", () => {
  const scan = parseLidar(new ArrayBuffer(0));
  for (const array of Object.values(scan)) expect(array).toHaveLength(0);
});

import { afterEach, expect, it, vi } from "vitest";
import { Group, Mesh, OrthographicCamera, Scene } from "three";
import type { RootState } from "@react-three/fiber";
import { driver } from "./driver";
import { setMotion } from "../prefs/motion";
import { HEIGHT } from "./glyphs";

// Test-only renderer and kernel path. No WebGL or network in the unit suite.
vi.mock("../kernel/load", () => ({
  loadKernel: async () => ({
    kernel: {
      loadLegs: () => 4,
      snapMovement: () => 1,
      arcPath: () => new Float32Array(48),
    },
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const ctx = new Proxy({}, { get: () => () => {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as CanvasRenderingContext2D,
  );
  const marks: string[] = [];
  vi.stubGlobal("performance", { now: () => Date.now(), mark: (s: string) => marks.push(s) });
  const canvas = document.createElement("canvas");
  const scene = new Scene();
  const camera = new OrthographicCamera();
  const gl = {
    domElement: canvas,
    compile: vi.fn(),
    render: vi.fn(),
    info: { render: { calls: 1 } },
  };
  const axis = { start: Date.UTC(2020, 0), end: Date.UTC(2022, 0) };
  const controls = {
    handle: document.createElement("div"),
    rail: document.createElement("div"),
    range: document.createElement("input"),
  };
  const api = driver(
    { scene, camera, gl, invalidate: vi.fn() } as unknown as RootState,
    "chi-halsted-roosevelt",
    [],
    axis,
    controls,
  );
  const frame = () => api.frame(360, 460);
  return { api, frame, gl, marks, canvas, scene, camera, controls };
}

it("starts the sweep after upload, accepts a key skip and releases its scene", () => {
  const { api, frame, gl, marks, canvas, scene } = setup();
  try {
    expect(gl.compile).toHaveBeenCalledOnce();
    frame();
    expect(gl.render).toHaveBeenCalledOnce();
    expect(marks).toEqual(["machine.warm"]);
    frame();
    expect(marks).toContain("time.sweep:start");
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(canvas.dataset.phase).toBe("settled");
    expect(marks).toContain("machine.tilt:end");
  } finally {
    api.dispose();
  }
  expect(scene.children).toHaveLength(0);
});

it("never shows a present-day story at a past date, including under reduced motion", async () => {
  setMotion("reduce");
  const { api, frame, marks, scene, camera } = setup();
  try {
    frame();
    frame();
    const initial = camera.matrixWorld.clone();
    await api.arrive("halsted-s:STRAIGHT", true, false);
    frame();
    const group = scene.children[0] as Group;
    const stem = group.children.find(
      (c) => c instanceof Mesh && c.geometry.type === "CylinderGeometry",
    ) as Mesh;
    expect(stem.scale.y).toBe(HEIGHT);
    expect(stem.visible).toBe(true);
    api.scrub(Date.UTC(2021, 0), true);
    frame();
    expect(stem.visible).toBe(false);
    expect(camera.matrixWorld.equals(initial)).toBe(true);
    expect(marks).not.toContain("machine.tilt:start");
  } finally {
    api.dispose();
  }
});

it("starts a vertical trace on a new public insert even without the drawing event", async () => {
  const { api, marks, frame } = setup();
  try {
    frame();
    frame();
    await api.arrive("halsted-s:STRAIGHT", false, false);
    expect(marks).toContain("neighbour.arrive:start");
    expect(marks).toContain("trace.rise:start");
  } finally {
    api.dispose();
  }
});

it("settles on the first visible frame if a press lands during warmup", () => {
  const { api, frame, marks, canvas } = setup();
  try {
    frame();
    window.dispatchEvent(new Event("pointerdown"));
    frame();
    expect(canvas.dataset.phase).toBe("settled");
    expect(marks).not.toContain("machine.tilt:start");
  } finally {
    api.dispose();
  }
});

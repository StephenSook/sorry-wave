import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { gsap } from "gsap";
import {
  Group,
  InstancedMesh,
  Mesh,
  OrthographicCamera,
  Points,
  Scene,
  ShaderMaterial,
} from "three";
import type { RootState } from "@react-three/fiber";
import { driver } from "./driver";
import * as motion from "./motion";
import * as layer from "./volumeLayer";
import { buildScene, STACK_MERGE_M } from "./scene";
import { groupSpots } from "../corner/geometry";
import { loadKernel } from "../kernel/load";
import { setMotion } from "../prefs/motion";
import { HEIGHT, type Glyph } from "./glyphs";
import chicago from "../../data/corners/chi-halsted-roosevelt.json";

// Test-only renderer and kernel path. No WebGL or network in the unit suite.
vi.mock("../kernel/load", () => ({
  loadKernel: vi.fn(async () => ({
    kernel: {
      loadLegs: () => 4,
      snapMovement: () => 1,
      arcPath: () => new Float32Array(48),
    },
  })),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

function stubCanvas() {
  const fillText = vi.fn();
  const ctx = new Proxy({}, { get: (_, key) => (key === "fillText" ? fillText : () => {}) });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as CanvasRenderingContext2D,
  );
  return fillText;
}

function setup(rows: Glyph[] = [], slug = "chi-halsted-roosevelt") {
  const fetchScan = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetchScan);
  const invalidate = vi.fn();
  const fillText = stubCanvas();
  const marks: string[] = [];
  vi.stubGlobal("performance", { now: () => Date.now(), mark: (s: string) => marks.push(s) });
  const canvas = document.createElement("canvas");
  const scene = new Scene();
  const camera = new OrthographicCamera();
  const context = {
    RENDERER: 0x1f01,
    getExtension: vi.fn<() => { UNMASKED_RENDERER_WEBGL: number } | null>(() => null),
    getParameter: vi.fn(() => "Apple M5 Pro"),
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    readPixels: vi.fn(),
  };
  const gl = {
    domElement: canvas,
    getContext: () => context,
    getPixelRatio: () => 2,
    compile: vi.fn(),
    render: vi.fn(),
    info: { render: { calls: 1 } },
    debug: {
      checkShaderErrors: true,
      onShaderError: null as null | ((...args: unknown[]) => void),
    },
  };
  const axis = { start: Date.UTC(2020, 0), end: Date.UTC(2022, 0) };
  const controls = {
    onLidarLoaded: vi.fn(),
    onLidarRemoved: vi.fn(),
    onHaze: vi.fn(),
    handle: document.createElement("div"),
    rail: document.createElement("div"),
    range: document.createElement("input"),
    labels: document.createElement("div"),
    readout: document.createElement("span"),
  };
  const api = driver(
    { scene, camera, gl, invalidate } as unknown as RootState,
    slug,
    rows,
    axis,
    controls,
  );
  const frame = () => api.frame(360, 460);
  return {
    api,
    frame,
    gl,
    marks,
    canvas,
    scene,
    camera,
    controls,
    fillText,
    fetchScan,
    invalidate,
  };
}

it.each([true, false])("avoids fetching on software WebGL (debug info: %s)", (debug) => {
  const { api, gl, fetchScan, frame } = setup();
  const context = gl.getContext();
  const unmasked = 0x9246;
  if (debug) context.getExtension.mockReturnValue({ UNMASKED_RENDERER_WEBGL: unmasked });
  context.getParameter.mockReturnValue("SwiftShader");
  try {
    frame();
    frame();
    expect(fetchScan).not.toHaveBeenCalled();
    expect(context.getExtension).toHaveBeenCalledWith("WEBGL_debug_renderer_info");
    expect(context.getParameter).toHaveBeenCalledExactlyOnceWith(
      debug ? unmasked : context.RENDERER,
    );
    expect(gl.render).toHaveBeenCalledTimes(2);
    expect(gl.domElement.dataset.lidar).toBe("skipped");
  } finally {
    api.dispose();
  }
});

it.each(["attached", "pending"])("disposes the %s scan exactly once", async (state) => {
  stubCanvas();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new ArrayBuffer(12))));
  const view = buildScene("chi-halsted-roosevelt", [], {
    start: Date.UTC(2020, 0),
    end: Date.UTC(2022, 0),
  });
  const points = await view.prepareLidar();
  expect(points).toBeInstanceOf(Points);
  expect(points!.parent).toBeNull();
  const geometryDisposed = vi.spyOn(points!.geometry, "dispose");
  const materialDisposed = vi.spyOn(points!.material as ShaderMaterial, "dispose");
  if (state === "attached") {
    view.addLidar(points!);
    expect(points!.parent).toBe(view.group);
  }
  view.dispose();
  expect(geometryDisposed).toHaveBeenCalledOnce();
  expect(materialDisposed).toHaveBeenCalledOnce();
  if (state === "pending") {
    view.addLidar(points!);
    expect(points!.parent).toBeNull();
  }
});

const volumeRows: Glyph[] = [1, 2, 3].map((z) => ({
  id: String(z),
  kind: "dot",
  x: 0,
  y: 0,
  z,
  occurredAt: Date.UTC(2020, 0, z),
}));

it.each(["attached", "pending", "removed"])(
  "releases the %s volume exactly once",
  async (state) => {
    stubCanvas();
    const fetchScan = vi.fn();
    vi.stubGlobal("fetch", fetchScan);
    const view = buildScene(chicago.slug, volumeRows, {
      start: Date.UTC(2020, 0),
      end: Date.UTC(2022, 0),
    });
    const mesh = (await view.prepareVolume())!;
    expect(await view.prepareVolume()).toBe(mesh);
    expect(fetchScan).not.toHaveBeenCalled();
    expect(mesh.parent).toBeNull();
    expect(mesh.geometry.parameters.width).toBe(2 * chicago.radius_m);
    expect(mesh.material.uniforms.uCut).toBe(view.u.uCut);
    const texture = vi.spyOn(mesh.material.uniforms.uDensity.value, "dispose");
    const geometry = vi.spyOn(mesh.geometry, "dispose");
    const material = vi.spyOn(mesh.material, "dispose");
    if (state !== "pending") {
      expect(view.addVolume(mesh)).toBe(true);
      expect(mesh.parent).toBe(view.group);
      expect(view.addVolume(mesh)).toBe(false);
    }
    if (state === "removed") {
      view.removeVolume();
      expect(mesh.parent).toBeNull();
      expect(texture).toHaveBeenCalledOnce();
      expect(view.addVolume(mesh)).toBe(false);
    }
    view.dispose();
    expect(view.addVolume(mesh)).toBe(false);
    expect(await view.prepareVolume()).toBeUndefined();
    expect(mesh.parent).toBeNull();
    expect(texture).toHaveBeenCalledOnce();
    expect(geometry).toHaveBeenCalledOnce();
    expect(material).toHaveBeenCalledOnce();
  },
);

function idleScan(rows: Glyph[] = [], { haze = false, scan = true } = {}) {
  const callbacks = new Map<number, () => void>();
  let id = 0;
  const request = vi.fn((callback: () => void) => {
    callbacks.set(++id, callback);
    return id;
  });
  vi.stubGlobal("requestIdleCallback", request);
  vi.stubGlobal("cancelIdleCallback", (key: number) => callbacks.delete(key));
  const runIdle = () => {
    const ready = [...callbacks.values()];
    callbacks.clear();
    for (const callback of ready) callback();
  };
  const view = setup(rows);
  const group = view.scene.children[0];
  const points = () => group.getObjectByProperty("isPoints", true);
  if (scan) view.fetchScan.mockResolvedValue(new Response(new ArrayBuffer(12)));
  else view.fetchScan.mockReturnValue(new Promise(() => {}));
  if (haze) view.api.haze(true);
  view.frame();
  view.frame();
  // Let the fetch, arrayBuffer and haze chunk promises finish without advancing the idle queue.
  const prepared = settle();
  return { ...view, request, runIdle, points, prepared };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it("reports loading until the scan attaches, then drawn until disposal", async () => {
  const { api, canvas, prepared, runIdle } = idleScan();
  try {
    expect.soft(canvas.dataset.lidar).toBe("loading");
    await prepared;
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect.soft(canvas.dataset.lidar).toBe("loading");
    runIdle();
    expect.soft(canvas.dataset.lidar).toBe("drawn");
  } finally {
    api.dispose();
  }
  expect(canvas.dataset.lidar).toBe("off");
});

it.each(["compile", "attach"])("reports a failed scan when %s fails", async (step) => {
  const { api, canvas, prepared, gl, scene, controls, runIdle, points } = idleScan();
  try {
    await prepared;
    window.dispatchEvent(new KeyboardEvent("keydown"));
    const fail = (): never => {
      throw new Error(step);
    };
    if (step === "compile") gl.compile.mockImplementationOnce(fail);
    else vi.spyOn(scene.children[0], "add").mockImplementationOnce(fail);
    runIdle();
    expect(points()).toBeUndefined();
    expect(controls.onLidarLoaded).not.toHaveBeenCalled();
    expect(canvas.dataset.lidar).toBe("failed");
  } finally {
    api.dispose();
  }
});

async function timedScan(rows: Glyph[] = [], options: Parameters<typeof idleScan>[1] = {}) {
  const view = idleScan(rows, options);
  window.dispatchEvent(new KeyboardEvent("keydown"));
  await view.prepared;
  view.runIdle();
  const layer = view.points() as Points;
  expect(layer).toBeInstanceOf(Points);
  const geometryDisposed = vi.spyOn(layer.geometry, "dispose");
  const materialDisposed = vi.spyOn(layer.material as ShaderMaterial, "dispose");
  let now = 0;
  const timer = vi.spyOn(performance, "now").mockImplementation(() => now);
  // gl.render returns once the commands are sent. The GPU time lands in the pixel read.
  let gpu = 0;
  view.gl.getContext().readPixels.mockImplementation(() => {
    now += gpu;
  });
  function draw(cost: number, gpuCost = 0) {
    now += 1000; // Idle time between frames is outside gl.render.
    gpu = gpuCost;
    view.gl.render.mockImplementationOnce(() => {
      now += cost;
    });
    view.frame();
    gpu = 0;
  }
  view.invalidate.mockClear();
  return { ...view, draw, timer, geometryDisposed, materialDisposed };
}

it.each([false, true])("never offers the haze on software WebGL (asked: %s)", (asked) => {
  const { api, gl, canvas, frame, controls } = setup(volumeRows);
  gl.getContext().getParameter.mockReturnValue("llvmpipe");
  try {
    expect.soft(canvas.dataset.volume).toBe("off");
    api.haze(asked);
    frame();
    frame();
    expect(canvas.dataset.volume).toBe("skipped");
    expect(controls.onHaze).not.toHaveBeenCalledWith("ready");
    expect(controls.onHaze).toHaveBeenCalledTimes(Number(asked));
    if (asked) expect(controls.onHaze).toHaveBeenCalledWith("lost");
    expect(gl.compile).toHaveBeenCalledOnce();
  } finally {
    api.dispose();
  }
});

it("offers the haze on a GPU and draws none until it is turned on", async () => {
  const { api, canvas, controls, prepared, runIdle, scene, points } = idleScan(volumeRows);
  try {
    await prepared;
    expect(controls.onHaze).toHaveBeenCalledExactlyOnceWith("ready");
    expect(canvas.dataset.volume).toBe("off");
    window.dispatchEvent(new KeyboardEvent("keydown"));
    runIdle();
    expect(points()).toBeInstanceOf(Points);
    expect(canvas.dataset.volume).toBe("off");
    expect(scene.getObjectByProperty("renderOrder", -2)).toBeUndefined();
  } finally {
    api.dispose();
  }
});

it("hides the switch at a sparse corner and skips a haze asked for there", async () => {
  const rows = volumeRows.slice(0, 2);
  const { api, canvas, controls, request, prepared } = idleScan(rows, { haze: true });
  try {
    await prepared;
    expect(controls.onHaze).toHaveBeenCalledExactlyOnceWith("lost");
    expect(canvas.dataset.volume).toBe("skipped");
    expect(request).not.toHaveBeenCalled();
  } finally {
    api.dispose();
  }
});

it("waits for idle after the intro, drag and snap even while the scan is pending", async () => {
  const animate = vi.spyOn(motion, "animate");
  const view = idleScan(volumeRows, { haze: true, scan: false });
  const { api, canvas, request, runIdle, gl, scene, prepared } = view;
  try {
    expect(canvas.dataset.volume).toBe("loading");
    await prepared;
    expect(request).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(request).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    window.dispatchEvent(new PointerEvent("pointerdown"));
    runIdle();
    expect(gl.compile).toHaveBeenCalledOnce();
    window.dispatchEvent(new PointerEvent("pointerup"));
    api.scrub(Date.UTC(2021, 0, 10), true);
    const snap = animate.mock.results.at(-1)!.value;
    snap.progress(0.5);
    runIdle();
    expect(gl.compile).toHaveBeenCalledOnce();
    snap.progress(1);
    runIdle();
    expect(canvas.dataset.volume).toBe("drawn");
    expect(canvas.dataset.lidar).toBe("loading");
    const mesh = scene.getObjectByProperty("renderOrder", -2) as Mesh;
    expect(mesh).toBeInstanceOf(Mesh);
    expect(gl.compile).toHaveBeenLastCalledWith(mesh, expect.any(OrthographicCamera), scene);
    const cut = (mesh.material as ShaderMaterial).uniforms.uCut;
    const before = cut.value;
    api.scrub(Date.UTC(2020, 2), false);
    expect(cut.value).toBeLessThan(before);
  } finally {
    api.dispose();
  }
  expect(canvas.dataset.volume).toBe("off");
});

it("ignores a late volume idle callback after disposal", async () => {
  const { api, request, canvas, gl, prepared } = idleScan(volumeRows, { haze: true, scan: false });
  await prepared;
  window.dispatchEvent(new KeyboardEvent("keydown"));
  api.dispose();
  expect(canvas.dataset.volume).toBe("off");
  request.mock.calls[0][0]();
  expect(gl.compile).toHaveBeenCalledOnce();
});

it("ignores a haze chunk that arrives after the haze was turned off", async () => {
  const { api, canvas, controls, prepared, request, scene } = idleScan(volumeRows, {
    scan: false,
  });
  const build = vi.spyOn(layer, "volumeLayer");
  try {
    await prepared;
    window.dispatchEvent(new KeyboardEvent("keydown"));
    api.haze(true);
    expect(canvas.dataset.volume).toBe("loading");
    api.haze(false);
    expect(canvas.dataset.volume).toBe("off");
    await settle();
    expect(request).not.toHaveBeenCalled();
    expect(scene.getObjectByProperty("renderOrder", -2)).toBeUndefined();
    expect(controls.onHaze).not.toHaveBeenCalledWith("lost");
    // The late chunk builds nothing: no grid, no texture held until the corner closes.
    expect(build).not.toHaveBeenCalled();
    api.haze(true);
    await settle();
    expect(build).toHaveBeenCalledOnce();
  } finally {
    api.dispose();
  }
});

it.each(["compile", "attach"])("keeps the scan when volume %s fails", async (step) => {
  const { api, canvas, controls, gl, scene, draw, points, runIdle } = await timedScan(volumeRows);
  try {
    for (let i = 0; i < 4; i++) draw(1);
    // The scan is measured and nothing else loads: a haze turned on later starts its own wait.
    api.haze(true);
    await settle();
    const fail = (): never => {
      throw Error(step);
    };
    if (step === "compile") gl.compile.mockImplementationOnce(fail);
    else vi.spyOn(scene.children[0], "add").mockImplementationOnce(fail);
    runIdle();
    expect(canvas.dataset.volume).toBe("failed");
    expect(controls.onHaze).toHaveBeenLastCalledWith("lost");
    expect(scene.getObjectByProperty("renderOrder", -2)).toBeUndefined();
    expect(points()).toBeInstanceOf(Points);
    expect(canvas.dataset.lidar).toBe("drawn");
  } finally {
    api.dispose();
  }
});

it("turns the haze off and back on, releasing each texture and waiting out a press", async () => {
  const { api, canvas, draw, runIdle, scene } = await timedScan(volumeRows, { haze: true });
  try {
    for (let i = 0; i < 4; i++) draw(1);
    runIdle();
    expect(canvas.dataset.volume).toBe("drawn");
    const mesh = scene.getObjectByProperty("renderOrder", -2) as Mesh;
    const texture = vi.spyOn((mesh.material as ShaderMaterial).uniforms.uDensity.value, "dispose");
    for (let i = 0; i < 4; i++) draw(1);
    api.haze(false);
    expect(canvas.dataset.volume).toBe("off");
    expect(mesh.parent).toBeNull();
    expect(texture).toHaveBeenCalledOnce();
    api.haze(true);
    expect(canvas.dataset.volume).toBe("loading");
    await settle();
    window.dispatchEvent(new PointerEvent("pointerdown"));
    runIdle();
    expect(canvas.dataset.volume).toBe("loading");
    window.dispatchEvent(new PointerEvent("pointerup"));
    runIdle();
    expect(canvas.dataset.volume).toBe("drawn");
    const again = scene.getObjectByProperty("renderOrder", -2) as Mesh;
    expect(again).toBeInstanceOf(Mesh);
    expect(again).not.toBe(mesh);
  } finally {
    api.dispose();
  }
  expect(canvas.dataset.volume).toBe("off");
});

it("draws the haze under reduced motion with no camera move", async () => {
  setMotion("reduce");
  const view = idleScan(volumeRows, { haze: true, scan: false });
  const { api, canvas, camera, prepared, request, runIdle, scene } = view;
  try {
    const before = camera.matrixWorld.clone();
    gsap.getTweensOf(canvas)[0].progress(1);
    await prepared;
    expect(request).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    runIdle();
    view.frame();
    expect(canvas.dataset.volume).toBe("drawn");
    expect(scene.getObjectByProperty("renderOrder", -2)).toBeInstanceOf(Mesh);
    expect(camera.matrixWorld.equals(before)).toBe(true);
  } finally {
    api.dispose();
  }
});

it.each(["compile", "render"])(
  "removes a haze whose shader fails at %s and says so",
  async (step) => {
    const view = await timedScan(volumeRows, { haze: true });
    const { api, canvas, controls, draw, gl, runIdle, scene, points } = view;
    // three.js reports a shader that fails to compile or link here, and never throws.
    const previous = vi.fn();
    const fail = () => gl.debug.onShaderError?.("gl", "program", "vertex", "fragment");
    try {
      for (let i = 0; i < 4; i++) draw(1);
      // Set after the scan's sample, which watches and then restores the handler it found.
      gl.debug.onShaderError = previous;
      if (step === "compile") gl.compile.mockImplementationOnce(fail);
      else gl.render.mockImplementationOnce(fail);
      runIdle();
      view.frame();
      expect(canvas.dataset.volume).toBe("failed");
      expect(controls.onHaze).toHaveBeenLastCalledWith("lost");
      expect(scene.getObjectByProperty("renderOrder", -2)).toBeUndefined();
      expect(previous).toHaveBeenCalledOnce();
      expect(gl.debug.onShaderError).toBe(previous);
      expect(points()).toBeInstanceOf(Points);
      expect(canvas.dataset.lidar).toBe("drawn");
    } finally {
      api.dispose();
    }
  },
);

it.each(["lidar", "volume"])("counts GPU time in the %s draw cost", async (slow) => {
  const { api, canvas, draw, gl, runIdle } = await timedScan(volumeRows, { haze: true });
  const { readPixels } = gl.getContext();
  // Sending the draw takes 1 ms either way. Only the slow layer keeps the GPU busy 30 ms more.
  const gpu = (name: string) => (name === slow ? 30 : 0);
  try {
    for (let i = 0; i < 4; i++) draw(1, gpu("lidar"));
    runIdle();
    for (let i = 0; i < 4; i++) draw(1, gpu("volume"));
    expect(readPixels).toHaveBeenCalledTimes(8);
    expect(readPixels).toHaveBeenLastCalledWith(0, 0, 1, 1, 0x1908, 0x1401, expect.any(Uint8Array));
    expect(canvas.dataset[slow]).toBe("dropped");
    expect(canvas.dataset[slow === "volume" ? "lidar" : "volume"]).toBe("drawn");
    // Outside a sample, a frame never waits for the GPU.
    draw(1);
    expect(readPixels).toHaveBeenCalledTimes(8);
  } finally {
    api.dispose();
  }
});

it.each(["lidar", "volume"])("drops only the slow %s after its own four draws", async (slow) => {
  const view = await timedScan(volumeRows, { haze: true });
  const { api, canvas, controls, draw, runIdle, scene, timer } = view;
  const costs = (name: string) => [600, 18, name === slow ? 31 : 30, 4];
  try {
    expect(canvas.dataset.volume).toBe("loading");
    for (const ms of costs("lidar")) draw(ms);
    runIdle();
    const mesh = scene.getObjectByProperty("renderOrder", -2) as Mesh;
    const texture = vi.spyOn((mesh.material as ShaderMaterial).uniforms.uDensity.value, "dispose");
    const times = costs("volume");
    for (const ms of times.slice(0, 3)) draw(ms);
    expect(canvas.dataset.volume).toBe("drawn");
    expect(texture).not.toHaveBeenCalled();
    draw(times[3]);
    draw(90);
    expect(timer).toHaveBeenCalledTimes(16);
    expect(canvas.dataset[slow]).toBe("dropped");
    expect(canvas.dataset[slow === "volume" ? "lidar" : "volume"]).toBe("drawn");
    expect(texture).toHaveBeenCalledTimes(Number(slow === "volume"));
    expect(mesh.parent === null).toBe(slow === "volume");
    expect(controls.onLidarRemoved).toHaveBeenCalledTimes(Number(slow === "lidar"));
    expect(controls.onHaze).toHaveBeenCalledTimes(1 + Number(slow === "volume"));
    if (slow === "volume") expect(controls.onHaze).toHaveBeenLastCalledWith("lost");
  } finally {
    api.dispose();
  }
});

it("drops a slow scan and hides its credit once after the fourth draw", async () => {
  const scan = await timedScan();
  const { api, draw, controls, points, invalidate } = scan;
  try {
    for (const ms of [32, 2, 40]) draw(ms);
    expect(points()).toBeInstanceOf(Points);
    expect(controls.onLidarLoaded).toHaveBeenCalledOnce();
    draw(17); // Median (17 + 32) / 2 = 24.5 ms.
    expect(points()).toBeUndefined();
    expect(invalidate).toHaveBeenCalledTimes(4); // Includes a clean draw of the road.
    window.dispatchEvent(new PointerEvent("pointerup"));
    scan.runIdle();
    draw(50);
    expect(scan.fetchScan).toHaveBeenCalledOnce();
    expect(scan.request).toHaveBeenCalledOnce();
    expect(controls.onLidarRemoved).toHaveBeenCalledOnce();
    expect(scan.canvas.dataset.lidar).toBe("dropped");
  } finally {
    api.dispose();
  }
  expect(scan.geometryDisposed).toHaveBeenCalledOnce();
  expect(scan.materialDisposed).toHaveBeenCalledOnce();
});

it("keeps a fast scan at a 24 ms median and stops timing after four draws", async () => {
  const { api, draw, timer, controls, points, invalidate, canvas } = await timedScan();
  try {
    for (const ms of [600, 18, 30, 4, 80, 80, 80, 80]) draw(ms);
    expect(timer).toHaveBeenCalledTimes(8);
    expect(canvas.dataset.lidar).toBe("drawn");
    expect(invalidate).toHaveBeenCalledTimes(3);
    expect(points()).toBeInstanceOf(Points);
    expect(controls.onLidarLoaded).toHaveBeenCalledOnce();
    expect(controls.onLidarRemoved).not.toHaveBeenCalled();
  } finally {
    api.dispose();
  }
});

it("ignores queued frames after disposal mid-measurement", async () => {
  const { api, draw, gl, controls, geometryDisposed, materialDisposed } = await timedScan();
  draw(50);
  api.dispose();
  gl.render.mockClear();
  for (const ms of [50, 50, 50]) draw(ms);
  expect(gl.render).not.toHaveBeenCalled();
  expect(controls.onLidarRemoved).not.toHaveBeenCalled();
  expect(geometryDisposed).toHaveBeenCalledOnce();
  expect(materialDisposed).toHaveBeenCalledOnce();
});

it("holds the scan through the intro and every page pointer until idle after release", async () => {
  const { api, canvas, runIdle, points, prepared, request } = idleScan();
  try {
    await prepared;
    expect(canvas.dataset.phase).toBe("tilting");
    runIdle();
    expect(points()).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(canvas.dataset.phase).toBe("settled");
    expect(request).toHaveBeenCalledOnce();
    const pointer = (type: string, pointerId: number) =>
      document.body.dispatchEvent(new PointerEvent(type, { pointerId, bubbles: true }));
    pointer("pointerdown", 1);
    pointer("pointerdown", 2);
    runIdle();
    expect(request).toHaveBeenCalledOnce();
    pointer("pointercancel", 2);
    runIdle();
    expect(points()).toBeUndefined();
    pointer("pointerup", 1);
    expect(points()).toBeUndefined();
    runIdle();
    expect(points()).toBeInstanceOf(Points);
  } finally {
    api.dispose();
  }
});

it("keeps the scan off the page when preparation finishes during a drag", async () => {
  const { api, canvas, points, prepared, runIdle } = idleScan();
  try {
    window.dispatchEvent(new PointerEvent("pointerdown"));
    expect(canvas.dataset.phase).toBe("settled");
    await prepared;
    runIdle();
    expect(points()).toBeUndefined();
    window.dispatchEvent(new PointerEvent("pointerup"));
    expect(points()).toBeUndefined();
    runIdle();
    expect(points()).toBeInstanceOf(Points);
  } finally {
    api.dispose();
  }
});

it("waits out a scrub snap and adds the scan once on the next idle callback", async () => {
  const animate = vi.spyOn(motion, "animate");
  const { api, gl, runIdle, points, prepared, controls, invalidate, request } = idleScan();
  try {
    window.dispatchEvent(new KeyboardEvent("keydown"));
    await prepared;
    api.scrub(Date.UTC(2021, 0, 10), true);
    const snap = animate.mock.results.at(-1)!.value;
    snap.progress(0.5);
    runIdle();
    expect(controls.handle.dataset.snapped).toBe("false");
    expect(gl.compile).toHaveBeenCalledOnce();
    expect(points()).toBeUndefined();
    expect(controls.onLidarLoaded).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
    snap.progress(1);
    expect(controls.handle.dataset.snapped).toBe("true");
    expect(points()).toBeUndefined();
    invalidate.mockClear();
    runIdle();
    expect(points()).toBeInstanceOf(Points);
    expect(gl.compile).toHaveBeenCalledTimes(2);
    expect(gl.compile).toHaveBeenCalledBefore(invalidate);
    window.dispatchEvent(new Event("pointerup"));
    runIdle();
    expect(invalidate).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledBefore(controls.onLidarLoaded);
    expect(controls.onLidarLoaded).toHaveBeenCalledOnce();
  } finally {
    api.dispose();
  }
});

it("waits for a jump's pulse and the delayed arrival fade before compiling the scan", async () => {
  const { api, gl, prepared, points, runIdle } = idleScan();
  try {
    window.dispatchEvent(new KeyboardEvent("keydown"));
    await prepared;
    const to = vi.spyOn(gsap, "to");
    api.focus({ id: "a", kind: "dot", x: 0, y: 0, z: 0, occurredAt: Date.UTC(2020, 0) });
    runIdle();
    expect(points()).toBeUndefined();
    const jump = to.mock.results.at(-1)!.value;
    jump.progress(1);
    const pulse = to.mock.results.at(-1)!.value;
    runIdle();
    expect(points()).toBeUndefined();
    pulse.progress(1);
    await api.arrive("halsted-s:STRAIGHT", true, false);
    const [rise, fade] = to.mock.results.slice(-2);
    rise.value.progress(1);
    runIdle();
    expect(points()).toBeUndefined();
    fade.value.progress(1);
    runIdle();
    expect(points()).toBeInstanceOf(Points);
    expect(gl.compile).toHaveBeenLastCalledWith(
      points(),
      expect.any(OrthographicCamera),
      expect.any(Scene),
    );
  } finally {
    api.dispose();
  }
});

it("waits for idle without moving the reduced-motion camera", async () => {
  setMotion("reduce");
  const { api, frame, canvas, camera, prepared, points, runIdle, request } = idleScan();
  try {
    const before = camera.matrixWorld.clone();
    gsap.getTweensOf(canvas)[0].progress(1);
    await prepared;
    expect(points()).toBeUndefined();
    expect(request).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
    runIdle();
    frame();
    expect(points()).toBeInstanceOf(Points);
    expect(camera.matrixWorld.equals(before)).toBe(true);
  } finally {
    api.dispose();
  }
});

it("ignores even a late idle callback after the corner is disposed", async () => {
  const { api, prepared, points, runIdle, request, invalidate, controls } = idleScan();
  window.dispatchEvent(new KeyboardEvent("keydown"));
  await prepared;
  api.dispose();
  invalidate.mockClear();
  runIdle();
  expect(points()).toBeUndefined();
  request.mock.calls[0][0]();
  expect(points()).toBeUndefined();
  expect(invalidate).not.toHaveBeenCalled();
  expect(controls.onLidarLoaded).not.toHaveBeenCalled();
});

it("loads one scan after the first draw and disposes its clipped points", async () => {
  setMotion("reduce");
  const { api, frame, scene, gl, camera, fetchScan, invalidate, controls } = setup();
  const data = new DataView(new ArrayBuffer(24));
  for (const offset of [0, 12]) {
    data.setInt16(offset, 300, true);
    data.setInt16(offset + 2, offset ? -200 : 300, true);
    data.setInt16(offset + 4, 500, true);
    data.setUint8(offset + 6, offset ? 5 : 2);
  }
  fetchScan.mockResolvedValue(new Response(data.buffer));
  expect(fetchScan).not.toHaveBeenCalled();
  expect.soft(gl.domElement.dataset.lidar).toBe("off");
  frame();
  expect(gl.render).toHaveBeenCalledBefore(fetchScan);
  frame();
  gsap.getTweensOf(gl.domElement)[0].progress(1);
  invalidate.mockClear();
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
  expect(controls.onLidarLoaded).toHaveBeenCalledOnce();
  const points = scene.getObjectByProperty("isPoints", true) as Points;
  expect(points).toBeInstanceOf(Points);
  const position = points.geometry.getAttribute("position");
  expect(position.count).toBe(1);
  expect([position.getX(0), position.getY(0)]).toEqual([30, -20]);
  expect(position.getZ(0)).toBeGreaterThan(-0.3);
  expect(position.getZ(0)).toBeLessThan(0);
  const color = points.geometry.getAttribute("color");
  expect(color.count).toBe(1);
  expect(color.getY(0)).toBeGreaterThan(color.getX(0));
  expect(points.renderOrder).toBeLessThan(0);
  const material = points.material as ShaderMaterial;
  expect(material.depthWrite).toBe(false);
  expect(material.uniforms.uZoom.value).toBe(camera.zoom);
  expect(material.uniforms.uPixelRatio.value).toBe(2);
  const geometryDisposed = vi.spyOn(points.geometry, "dispose");
  const materialDisposed = vi.spyOn(material, "dispose");
  frame();
  expect(fetchScan).toHaveBeenCalledOnce();
  api.dispose();
  expect(geometryDisposed).toHaveBeenCalledOnce();
  expect(materialDisposed).toHaveBeenCalledOnce();
});

const scans = [
  "ga-chastain-frey",
  "ga-frey-skipspann",
  "nyc-atlantic-flatbush",
  "chi-halsted-roosevelt",
];

it.each(scans)("draws only the returns inside the road disc for %s", async (slug) => {
  const bytes = await readFile(`data/lidar/${slug}.bin`);
  const { radius_m } = JSON.parse(await readFile(`data/corners/${slug}.json`, "utf8"));
  let inside = 0;
  for (let i = 0; i < bytes.length; i += 12) {
    if (Math.hypot(bytes.readInt16LE(i), bytes.readInt16LE(i + 2)) <= 10 * radius_m) inside++;
  }
  expect(inside).toBeGreaterThan(0);
  const { api, frame, scene, fetchScan } = setup([], slug);
  fetchScan.mockResolvedValue(new Response(new Uint8Array(bytes)));
  frame();
  frame();
  window.dispatchEvent(new KeyboardEvent("keydown"));
  try {
    await vi.waitFor(() => {
      const points = scene.getObjectByProperty("isPoints", true) as Points;
      expect(points?.geometry.getAttribute("position").count).toBe(inside);
    });
  } finally {
    api.dispose();
  }
});

it.each(scans)(
  "aborts %s and ignores a late response even if fetch ignores the abort",
  async (slug) => {
    const { api, frame, scene, fetchScan, invalidate, controls, canvas } = setup([], slug);
    const group = scene.children[0];
    let finish!: (response: Response) => void;
    fetchScan.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    frame();
    const [url, options] = fetchScan.mock.calls[0];
    expect(url).toContain(slug + ".bin");
    expect(options?.signal?.aborted).toBe(false);
    api.dispose();
    expect(options?.signal?.aborted).toBe(true);
    invalidate.mockClear();
    finish(new Response(new ArrayBuffer(12)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(group.getObjectByProperty("isPoints", true)).toBeUndefined();
    expect(canvas.dataset.lidar).toBe("off");
    expect(controls.onLidarLoaded).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  },
);

it.each(["offline", "http", "truncated", "empty"])(
  "keeps the original floor on %s",
  async (mode) => {
    const { api, frame, scene, fetchScan, invalidate, controls, canvas } = setup();
    if (mode === "http")
      fetchScan.mockResolvedValue(new Response(new ArrayBuffer(12), { status: 404 }));
    if (mode === "truncated") fetchScan.mockResolvedValue(new Response(new ArrayBuffer(13)));
    if (mode === "empty") fetchScan.mockResolvedValue(new Response(new ArrayBuffer(0)));
    frame();
    invalidate.mockClear();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scene.getObjectByProperty("isPoints", true)).toBeUndefined();
    expect.soft(canvas.dataset.lidar).toBe("failed");
    expect(controls.onLidarLoaded).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    api.dispose();
  },
);

it("paints each road leg and the north marker into the floor once", () => {
  const { api, frame, fillText } = setup();
  try {
    frame();
    frame();
    expect(fillText.mock.calls.map(([text]) => text)).toEqual([
      ...chicago.legs.map((leg) => leg.name),
      "N",
    ]);
  } finally {
    api.dispose();
  }
});

it("counts the entire selected month and excludes the first day of the next month", () => {
  const rows = [Date.UTC(2021, 0), Date.UTC(2020, 11, 31), Date.UTC(2020, 11, 1)].map(
    (occurredAt, i): Glyph => ({ id: String(i), kind: "dot", x: 0, y: 0, z: 0, occurredAt }),
  );
  const { api, controls } = setup(rows);
  try {
    // The axis runs to a year after the newest record: the readout says where records stop.
    expect(controls.readout).toHaveTextContent("THROUGH JAN 2022 · 3 OF 3 · LAST RECORD JAN 2021");
    api.scrub(Date.UTC(2021, 0), false);
    expect(controls.readout.textContent).toBe("THROUGH JAN 2021 · 3 OF 3");
    api.scrub(Date.UTC(2020, 11), false);
    expect(controls.readout.textContent).toBe("THROUGH DEC 2020 · 2 OF 3");
    api.scrub(Date.UTC(2020, 10), false);
    expect(controls.readout).toHaveTextContent("THROUGH NOV 2020 · 0 OF 3");
  } finally {
    api.dispose();
  }
});

it("keeps the date short on the handle and reads the whole month on the slider", () => {
  const { api, controls } = setup();
  try {
    api.scrub(Date.UTC(2021, 11), false);
    expect(controls.handle).toHaveTextContent("DEC 2021");
    expect(controls.range).toHaveAttribute("aria-valuetext", "December 2021");
  } finally {
    api.dispose();
  }
});

it("sizes marks in CSS pixels on a high density screen and updates on resize", () => {
  const dot: Glyph = { id: "a", kind: "dot", x: 0, y: 0, z: 0, occurredAt: Date.UTC(2020, 0) };
  const { api, frame, scene, camera } = setup([
    dot,
    { ...dot, id: "b", kind: "arrow", bearing: 90 },
  ]);
  try {
    frame();
    const [dots, arrows] = scene.children[0].children.filter((c) => c instanceof InstancedMesh);
    expect(arrows.geometry.getAttribute("position").getX(1) * 2).toBe(6.5);
    const uniforms = (dots.material as ShaderMaterial).uniforms;
    expect(uniforms.uPixelRatio.value).toBe(2);
    expect(uniforms.uZoom.value).toBe(camera.zoom);
    api.frame(220, 460);
    expect(uniforms.uZoom.value).toBe(camera.zoom);
  } finally {
    api.dispose();
  }
});

it("regroups lit records before counting stacks and restores all spots on clear", () => {
  setMotion("reduce");
  // The busiest point joins both sides until the movement hides it from the count.
  const key = "halsted-s:STRAIGHT";
  const rows = Array.from({ length: 128 }, (_, i): Glyph => ({
    id: String(i),
    x: (i < 45 ? 0 : i < 86 ? -0.75 : 0.75) * STACK_MERGE_M,
    y: 0,
    kind: i < 45 ? "dot" : "arrow",
    key: i < 45 ? undefined : key,
    occurredAt: Date.UTC(2021, 0),
    z: HEIGHT / 2,
  }));
  const { api, frame, controls } = setup(rows);
  function check(points: Glyph[]) {
    frame();
    const spots = groupSpots(
      points.map((g) => [g.x, g.y]),
      STACK_MERGE_M,
    );
    const labels = controls.labels.querySelectorAll("span:not([hidden])");
    expect(Array.from(labels, (label) => label.textContent)).toEqual(
      spots.map((spot) => spot.count + " STACKED HERE"),
    );
  }
  try {
    frame();
    frame();
    check(rows);
    api.select(key);
    check(rows.filter((g) => g.key === key));
    api.select("halsted-s:LEFT");
    check([]);
    api.select();
    check(rows);
  } finally {
    api.dispose();
  }
});

it("lights a crash whose other vehicle moved the selected way, then gives it its own key back", () => {
  setMotion("reduce");
  const at = { y: 0, kind: "arrow", occurredAt: Date.UTC(2021, 0), z: HEIGHT / 2 } as const;
  const rows: Glyph[] = [
    { ...at, id: "own", x: 0, key: "halsted-s:LEFT" },
    { ...at, id: "other", x: 9, key: "halsted-s:STRAIGHT", others: ["halsted-s:LEFT"] },
    { ...at, id: "neither", x: 18, key: "halsted-s:STRAIGHT" },
    { ...at, id: "far", x: 27, key: "halsted-s:RIGHT" },
  ];
  const { api, frame, scene } = setup(rows);
  try {
    frame();
    frame();
    const arrows = scene.getObjectsByProperty("isInstancedMesh", true)[0] as InstancedMesh;
    const { uLitKey } = (arrows.material as ShaderMaterial).uniforms;
    // As the vertex shader reads it: lit when the instance's key is the lit key.
    const lit = () => {
      const keys = arrows.geometry.getAttribute("aKey");
      return rows.map((_, i) => keys.getX(i) === uLitKey.value);
    };
    const keysHeld = () => {
      const keys = arrows.geometry.getAttribute("aKey");
      return rows.map((_, i) => keys.getX(i));
    };
    const own = keysHeld();
    api.select("halsted-s:LEFT");
    expect(lit()).toEqual([true, true, false, false]);
    // Straight to a third movement: the other vehicle's key does not stay behind.
    api.select("halsted-s:RIGHT");
    expect(lit()).toEqual([false, false, false, true]);
    expect(keysHeld()).toEqual(own);
    api.select("halsted-s:LEFT");
    api.select();
    expect(lit()).toEqual([false, false, false, false]);
    expect(keysHeld()).toEqual(own);
  } finally {
    api.dispose();
  }
});

it("labels and dims only spots over 40, grouped like the 2D drawing", () => {
  setMotion("reduce");
  // 41 records at one spot and 40 at a spot farther away than the 2D merge distance.
  const rows = Array.from({ length: 81 }, (_, i): Glyph => ({
    id: String(i),
    x: i < 41 ? 2 : 2 + STACK_MERGE_M + 5,
    y: 1,
    kind: "dot",
    occurredAt: Date.UTC(2021, 0),
    z: HEIGHT / 2,
  }));
  const { api, frame, controls, scene } = setup(rows);
  try {
    frame();
    frame();
    frame();
    expect(controls.labels).toHaveTextContent("41 STACKED HERE");
    expect(controls.labels).not.toHaveTextContent("40 STACKED HERE");
    const mesh = scene.children[0].children.find((c) => c instanceof InstancedMesh)!;
    const opacity = mesh.geometry.getAttribute("aOpacity");
    expect(opacity.getX(0)).toBeCloseTo(0.2);
    expect(opacity.getX(41)).toBeCloseTo(0.74);
    api.scrub(Date.UTC(2020, 1), true);
    frame();
    expect(controls.labels.firstElementChild).toHaveAttribute("hidden");
  } finally {
    api.dispose();
  }
  expect(controls.labels).toBeEmptyDOMElement();
});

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

it.each([0.5, 1])("keeps the camera fixed after reducing motion at pan progress %s", (progress) => {
  setMotion("full");
  const animate = vi.spyOn(motion, "animate");
  const edge: Glyph = {
    id: "edge",
    kind: "dot",
    x: 12.2,
    y: -24.99,
    z: 0,
    occurredAt: Date.UTC(2020, 0),
  };
  const center = {
    ...edge,
    id: "center",
    x: 0,
    y: 0,
    z: HEIGHT / 2,
    occurredAt: Date.UTC(2021, 0),
  };
  const { api, camera, controls } = setup([edge, center]);
  const frame = () => api.frame(500, 624);
  try {
    frame();
    frame();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    frame();
    const initial = camera.matrixWorld.clone();
    api.focus(edge);
    const jump = animate.mock.results.at(-1)!;
    expect(jump.type).toBe("return");
    jump.value.progress(progress);
    frame();
    const panned = camera.matrixWorld.clone();
    expect(panned.equals(initial)).toBe(false);
    setMotion("reduce");
    frame();
    expect(camera.matrixWorld.equals(panned)).toBe(true);
    expect(controls.handle).toHaveTextContent("JAN 2020");
    api.scrub(Date.UTC(2020, 5), true);
    frame();
    expect(camera.matrixWorld.equals(panned)).toBe(true);
    api.focus(center);
    frame();
    expect(controls.handle).toHaveTextContent("JAN 2021");
    expect(camera.matrixWorld.equals(panned)).toBe(true);
  } finally {
    api.dispose();
  }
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

it("ignores a kernel failure from a closed view after reopening", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(loadKernel).mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
  const closed = setup();
  const pending = closed.api.arrive("halsted-s:STRAIGHT", false, true);
  closed.api.dispose();
  const reopened = setup();
  try {
    await reopened.api.arrive("halsted-s:STRAIGHT", false, true);
    reject(new Error("Old request failed"));
    await expect(pending).resolves.toBeUndefined();
  } finally {
    reopened.api.dispose();
  }
});

it("ignores a superseded failure but reports the current kernel failure", async () => {
  const error = new Error("Kernel unavailable");
  vi.mocked(loadKernel).mockRejectedValueOnce(error);
  const { api } = setup();
  try {
    const stale = api.arrive("halsted-s:STRAIGHT", false, true);
    const current = api.arrive("halsted-s:LEFT", true, false);
    await expect(current).rejects.toBe(error);
    await expect(stale).resolves.toBeUndefined();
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

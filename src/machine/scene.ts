import {
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Points,
  RingGeometry,
  ShaderMaterial,
  Vector3,
} from "three";
import { spotMergeM } from "../corner/geometry";
import chi from "../../data/corners/chi-halsted-roosevelt.json";
import nyc from "../../data/corners/nyc-atlantic-flatbush.json";
import ga from "../../data/corners/ga-chastain-frey.json";
import skip from "../../data/corners/ga-frey-skipspann.json";
import chiScan from "../../data/lidar/chi-halsted-roosevelt.bin?url&no-inline";
import nycScan from "../../data/lidar/nyc-atlantic-flatbush.bin?url&no-inline";
import gaScan from "../../data/lidar/ga-chastain-frey.bin?url&no-inline";
import skipScan from "../../data/lidar/ga-frey-skipspann.bin?url&no-inline";
import { lidarLayer } from "./lidarLayer";
// Type only: the haze code loads in its own chunk the first time someone turns it on.
import type { VolumeMesh } from "./volumeLayer";
import { TURN, type SorryKernel } from "../kernel/api";
import { ARC_LANE_OFFSET_M, ARC_POINTS } from "../kernel/place";
import { HEIGHT, matchesKey, type Glyph, type Axis } from "./glyphs";
import { TILT } from "./camera";
import glyphVertex from "./shaders/glyph.vert.glsl?raw";
import glyphFragment from "./shaders/glyph.frag.glsl?raw";
import floorVertex from "./shaders/floor.vert.glsl?raw";
import floorFragment from "./shaders/floor.frag.glsl?raw";

const maps = [
  { ...chi, scan: chiScan },
  { ...nyc, scan: nycScan },
  { ...ga, scan: gaScan },
  { ...skip, scan: skipScan },
];
const gold = 0xffd21f;
/** The kerb grey of the 2D drawing (--color-kerb), for the years slab's edge. */
const kerb = 0x7a8091;
export const STACK_LIMIT = 40;
/** The 2D drawing's spot merge distance on a phone (its coarsest), in metres. */
export const STACK_MERGE_M = spotMergeM(0);

/**
 * Each glyph's spot, by the same rule as groupSpots in src/corner/geometry.ts: exact positions
 * busiest first, each joining the first spot already within mergeM metres. A spot is the list
 * of its glyphs, so its length is the count the 2D drawing shows for that spot.
 */
export function spotMembers(rows: readonly Glyph[], mergeM: number): Map<Glyph, Glyph[]> {
  const exact = new Map<string, Glyph[]>();
  for (const g of rows) {
    const key = g.x + "," + g.y;
    const at = exact.get(key);
    if (at) at.push(g);
    else exact.set(key, [g]);
  }
  const busiestFirst = [...exact.values()].sort(
    (a, b) => b.length - a.length || a[0].x - b[0].x || a[0].y - b[0].y,
  );
  const spots: { x: number; y: number; members: Glyph[] }[] = [];
  for (const group of busiestFirst) {
    const { x, y } = group[0];
    const home = spots.find((s) => Math.hypot(s.x - x, s.y - y) < mergeM);
    if (home) home.members.push(...group);
    else spots.push({ x, y, members: [...group] });
  }
  const out = new Map<Glyph, Glyph[]>();
  for (const s of spots) for (const g of s.members) out.set(g, s.members);
  return out;
}

// The road points are metres east and north of this map's centre. Stroke widths
// distinguish carriageways in the drawing and do not represent measured widths.
function floorTexture(map: (typeof maps)[number]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#10131c";
  ctx.fillRect(0, 0, 1024, 1024);
  ctx.translate(512, 512);
  ctx.scale(512 / map.radius_m, -512 / map.radius_m);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let n = -40; n <= 40; n += 5) {
    ctx.moveTo(n, -40);
    ctx.lineTo(n, 40);
    ctx.moveTo(-40, n);
    ctx.lineTo(40, n);
  }
  ctx.lineWidth = 0.12;
  ctx.strokeStyle = "#262b38";
  ctx.stroke();
  for (const [pass, color] of ["#7a8091", "#262b38", "#8e93a0"].entries()) {
    for (const road of map.roads) {
      const width = road.oneway === "yes" ? 5 : 9;
      ctx.beginPath();
      for (const [x, y] of road.points) ctx.lineTo(x, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = [width + 0.6, width, 0.2][pass];
      ctx.setLineDash(pass === 2 ? [1.6, 1.8] : []);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = '600 2.5px "Saira Variable", sans-serif';
  const squash = Math.cos(TILT);
  for (const leg of map.legs) {
    const angle = (leg.bearingDeg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(36 * Math.sin(angle), 36 * Math.cos(angle));
    ctx.lineTo(40 * Math.sin(angle), 40 * Math.cos(angle));
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = "#fff";
    ctx.stroke();

    // Undo the canvas reflection and the settled camera's foreshortening
    // before aligning the text with the projected road.
    const east = Math.sin(angle),
      north = Math.cos(angle);
    ctx.save();
    ctx.translate(22 * east, 22 * north);
    ctx.scale(1, -1 / squash);
    ctx.rotate(Math.atan2(-north * squash, east) + (east < 0 ? Math.PI : 0));
    const width = 27 * Math.hypot(east, north * squash);
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = "#070912";
    ctx.strokeText(leg.name, 0, 0, width);
    ctx.fillText(leg.name, 0, 0, width);
    ctx.restore();
  }
  ctx.translate(19, 19);
  ctx.scale(1, -1 / squash);
  ctx.beginPath();
  ctx.moveTo(0, -5);
  ctx.lineTo(1.6, 0);
  ctx.lineTo(0, -1);
  ctx.lineTo(-1.6, 0);
  ctx.fill();
  ctx.font = '700 3px "Saira Variable", sans-serif';
  ctx.fillText("N", 0, 2);
  return new CanvasTexture(canvas);
}

export function buildScene(slug: string, rows: Glyph[], axis: Axis) {
  const map = maps.find((m) => m.slug === slug);
  if (!map) throw Error("Unknown corner");
  const { legs, scan, radius_m } = map;
  const group = new Group();
  const texture = floorTexture(map);
  const floor = new Mesh(
    new PlaneGeometry(2 * radius_m, 2 * radius_m),
    new ShaderMaterial({
      vertexShader: floorVertex,
      fragmentShader: floorFragment,
      uniforms: { uMap: { value: texture } },
    }),
  );
  floor.position.z = -0.3;
  group.add(floor);

  const keys = [...new Set(rows.flatMap((r) => (r.key ? [r.key, ...(r.others ?? [])] : [])))];
  /** A glyph's key while `selected` is lit: that one when its crash matches, else its own. */
  const keyId = (g: Glyph, selected?: string) =>
    keys.indexOf((matchesKey(g, selected) ? selected : g.key) ?? "");
  // Group before splitting into draw calls so a dot and an arrow can share a spot. Spots use
  // the 2D drawing's rule and merge distance, so a stack's count matches the 2D spot count.
  const spotOf = spotMembers(rows, STACK_MERGE_M);
  function stacks(key?: string) {
    // Like RecordLayer, filter before grouping. Dim records cannot anchor a lit spot.
    const members = key
      ? spotMembers(
          rows.filter((g) => matchesKey(g, key)),
          STACK_MERGE_M,
        )
      : spotOf;
    const large = [...new Set(members.values())].filter((spot) => spot.length > STACK_LIMIT);
    return large.map((stack) => stack.sort((a, b) => a.z - b.z));
  }
  const u = {
    uZoom: { value: 1 },
    uPixelRatio: { value: 1 },
    uRise: { value: 0 },
    uSweep: { value: 0 },
    uCut: { value: HEIGHT },
    uLitKey: { value: -1 },
    uBlend: { value: 1 },
    uPulse: { value: 0 },
    uFocus: { value: -1 },
  };
  const batches: InstancedMesh[] = [];
  /** The glyph each instance of a batch draws, in order. */
  const drawn = new Map<InstancedMesh, Glyph[]>();
  const year = new Date(axis.start).getUTCFullYear();
  for (const kind of ["dot", "arrow"] as const) {
    const items = rows.map((g, i) => ({ g, i })).filter(({ g }) => g.kind === kind);
    if (!items.length) continue;
    const size = kind === "dot" ? 3 : 6.5;
    const geometry = new PlaneGeometry(size, size);
    function attribute(name: string, values: number[]) {
      geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(values), 1));
    }
    attribute(
      "aDate",
      items.map(({ g }) => g.z),
    );
    attribute(
      "aKey",
      items.map(({ g }) => (g.key ? keyId(g) : -2)),
    );
    const opacity = items.map(({ g }) => (spotOf.get(g)!.length > STACK_LIMIT ? 0.2 : 0.74));
    attribute("aOpacity", opacity);
    attribute("aLit", opacity);
    attribute(
      "aIndex",
      items.map(({ i }) => i),
    );
    // The final lift must still have 500 ms, including on longer histories.
    attribute(
      "aDelay",
      items.map(({ g }) => Math.min(400, 40 * (new Date(g.occurredAt).getUTCFullYear() - year))),
    );
    const mesh = new InstancedMesh(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: glyphVertex,
        fragmentShader: glyphFragment,
        uniforms: { ...u, uArrow: { value: kind === "arrow" } },
      }),
      items.length,
    );
    mesh.frustumCulled = false;
    const matrix = new Matrix4();
    items.forEach(({ g }, i) =>
      mesh.setMatrixAt(
        i,
        matrix.makeRotationZ(Math.PI - ((g.bearing ?? 0) * Math.PI) / 180).setPosition(g.x, g.y, 0),
      ),
    );
    batches.push(mesh);
    drawn.set(
      mesh,
      items.map(({ g }) => g),
    );
    group.add(mesh);
  }

  // Freeze the last displayed opacity on a change of selection, even mid-fade.
  function select(key?: string) {
    const id = key ? keys.indexOf(key) : -1;
    const next = key && id < 0 ? -3 : id;
    if (next === u.uLitKey.value) return false;
    for (const [{ geometry }, glyphs] of drawn) {
      const lit = geometry.getAttribute("aLit"),
        opacity = geometry.getAttribute("aOpacity"),
        keyIds = geometry.getAttribute("aKey");
      for (let i = 0; i < lit.count; i++) {
        const to =
          u.uLitKey.value === -1 ? opacity.getX(i) : keyIds.getX(i) === u.uLitKey.value ? 1 : 0.08;
        lit.setX(i, lit.getX(i) + (to - lit.getX(i)) * u.uBlend.value);
        // After the opacity above is read with the old key: a glyph holds one key at a time.
        if (glyphs[i]!.key) keyIds.setX(i, keyId(glyphs[i]!, key));
      }
      lit.needsUpdate = true;
      keyIds.needsUpdate = true;
    }
    u.uLitKey.value = next;
    u.uBlend.value = 0;
    return true;
  }

  const slab = new Group();
  // The "now" slab is chrome, not a story: ink and kerb grey, as the 2D drawing's frame is.
  const fill = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.03,
    depthWrite: false,
  });
  slab.add(
    new Mesh(new CircleGeometry(40, 128), fill),
    new Mesh(
      new RingGeometry(39.6, 40, 128),
      new MeshBasicMaterial({ color: kerb, transparent: true, opacity: 0.85, depthWrite: false }),
    ),
  );
  slab.position.z = HEIGHT;
  group.add(slab);

  const stem = new Mesh(
    new CylinderGeometry(0.33, 0.33, 1, 8),
    new MeshBasicMaterial({ color: gold, transparent: true, opacity: 0 }),
  );
  stem.rotation.x = Math.PI / 2;
  const ink = new LineBasicMaterial({ color: gold, transparent: true, opacity: 0 });
  const arrow = new Line(
    new BufferGeometry().setFromPoints(Array.from({ length: ARC_POINTS }, () => new Vector3())),
    ink,
  );
  arrow.frustumCulled = false;
  const tip = new Mesh(
    new ConeGeometry(1.5, 4, 12),
    new MeshBasicMaterial({ color: gold, transparent: true, opacity: 0 }),
  );
  group.add(stem, arrow, tip);

  function trace(kernel: SorryKernel, key: string) {
    const [leg, turn] = key.split(":");
    const from = legs.findIndex((l) => l.legId === leg);
    if (from < 0 || !Object.hasOwn(TURN, turn)) return false;
    kernel.loadLegs(legs.map((l) => l.bearingDeg));
    const to = kernel.snapMovement(from, TURN[turn as keyof typeof TURN]);
    if (to < 0) return false;
    const path = kernel.arcPath(from, to, ARC_LANE_OFFSET_M, ARC_POINTS);
    if (path.length !== ARC_POINTS * 2) return false;
    const positions = arrow.geometry.getAttribute("position");
    for (let i = 0; i < ARC_POINTS; i++)
      positions.setXYZ(i, path[2 * i], path[2 * i + 1], HEIGHT + 0.3);
    positions.needsUpdate = true;
    stem.position.set(path[0], path[1], 0);
    tip.position.set(path.at(-2)!, path.at(-1)!, HEIGHT + 0.3);
    tip.rotation.z =
      Math.atan2(path.at(-1)! - path.at(-3)!, path.at(-2)! - path.at(-4)!) - Math.PI / 2;
    return true;
  }

  const controller = new AbortController();
  // Own the scan from preparation through attachment so it can be released early.
  let layer: ReturnType<typeof lidarLayer>;
  async function prepareLidar(): Promise<Points | undefined> {
    const { signal } = controller;
    try {
      const response = await fetch(scan, { signal });
      if (!response.ok || signal.aborted) return;
      const buf = await response.arrayBuffer();
      if (signal.aborted) return;
      layer = lidarLayer(buf, radius_m, u);
      return layer;
    } catch {
      // Decoration only. The road texture is already visible.
      return;
    }
  }

  function attach(object: Points | Mesh, prepared: Points | Mesh | undefined) {
    if (controller.signal.aborted || object !== prepared || object.parent) return false;
    try {
      group.add(object);
      return true;
    } catch {
      return false;
    }
  }

  function addLidar(points: Points) {
    return attach(points, layer);
  }

  function removeLidar() {
    if (!layer) return;
    layer.removeFromParent();
    layer.geometry.dispose();
    layer.material.dispose();
    layer = undefined;
  }

  let volume: VolumeMesh | undefined;
  /**
   * Resolves undefined with too few records, after disposal, or when `wanted` says the
   * haze was turned off while its code loaded (then nothing is built). Rejects if the
   * chunk fails.
   */
  async function prepareVolume(wanted = () => true): Promise<VolumeMesh | undefined> {
    if (controller.signal.aborted) return;
    const { volumeLayer } = await import("./volumeLayer");
    if (controller.signal.aborted || !wanted()) return;
    return (volume ??= volumeLayer(rows, radius_m, u.uCut, gold));
  }

  function addVolume(mesh: Mesh) {
    return attach(mesh, volume);
  }

  function removeVolume() {
    if (!volume) return;
    volume.removeFromParent();
    volume.geometry.dispose();
    volume.material.dispose();
    volume = undefined;
  }

  function dispose() {
    controller.abort();
    removeLidar();
    removeVolume();
    group.traverse((obj) => {
      if (obj instanceof Mesh || obj instanceof Line || obj instanceof Points) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
    });
    for (const mesh of batches) mesh.dispose();
    texture.dispose();
  }
  return {
    group,
    u,
    slab,
    stem,
    arrow,
    tip,
    select,
    trace,
    dispose,
    batches,
    stacks,
    prepareLidar,
    addLidar,
    removeLidar,
    prepareVolume,
    addVolume,
    removeVolume,
  };
}

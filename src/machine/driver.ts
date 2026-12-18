import { gsap } from "gsap";
import { OrthographicCamera, Points, Vector3 } from "three";
import type { RootState } from "@react-three/fiber";
import { loadKernel } from "../kernel/load";
import { motionMode, onMotionChange } from "../prefs/motion";
import { fit } from "./camera";
import { dateZ, HEIGHT, monthSnap, type Glyph, type Axis } from "./glyphs";
import { isSoftwareRenderer } from "./lidar";
import { animate, mark, motion } from "./motion";
import { buildScene, STACK_LIMIT } from "./scene";
import type { VolumeMesh } from "./volumeLayer";
/** Half the date handle's height plus a small gap, in CSS pixels. */
const HANDLE_CLEAR_PX = 36;
/** Where a sampled frame's one-pixel read lands. Its value is never used. */
const onePixel = new Uint8Array(4);

const dateText = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export type Controls = {
  handle: HTMLDivElement;
  range: HTMLInputElement;
  rail: HTMLDivElement;
  labels: HTMLDivElement;
  readout: HTMLSpanElement | null;
  onLidarLoaded: () => void;
  onLidarRemoved: () => void;
  /** "ready": this GPU can draw the haze. "lost": a haze that was turned on cannot be drawn. */
  onHaze: (state: HazeState) => void;
};
export type HazeState = "ready" | "lost";

export function driver(
  { scene, gl, camera, invalidate }: RootState,
  slug: string,
  rows: Glyph[],
  axis: Axis,
  controls: Controls,
) {
  if (!(camera instanceof OrthographicCamera))
    throw Error("The time view needs an orthographic camera");
  const view = buildScene(slug, rows, axis);
  const { u, group, slab, stem, arrow, tip } = view;
  const { handle, rail, range } = controls;
  function stackLabel(stack: Glyph[]) {
    const label = document.createElement("span");
    label.className =
      "absolute -translate-x-1/2 rounded bg-panel px-2 font-display text-label whitespace-nowrap text-ink-body uppercase tabular-nums";
    label.hidden = true;
    controls.labels.append(label);
    return { label, stack, point: new Vector3() };
  }
  let labels = view.stacks().map(stackLabel);
  const lastRecord = rows.length
    ? rows.reduce((m, row) => Math.max(m, row.occurredAt), -Infinity)
    : undefined;
  /** The first moment of the month after `ms`, in UTC. */
  const nextMonth = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1);
  };
  const canvas = gl.domElement;
  const reduced = () => motionMode() === "reduce";
  const pose = { tilt: reduced() ? 1 : 0, pan: 0 };
  const clock = { time: axis.end };
  const story = { lift: 0, opacity: 0 };
  let target: Vector3 | undefined;
  let warm = false,
    frames = 0,
    disposed = false;
  let intro: gsap.core.Timeline | undefined;
  let jump: gsap.core.Tween | undefined;
  let pendingKey: string | undefined;
  let generation = 0;
  let kernelReady: ReturnType<typeof loadKernel> | undefined;
  const repaint = () => invalidate();
  scene.add(group);
  gl.compile(scene, camera);
  canvas.style.opacity = "0";
  canvas.dataset.phase = "warming";
  canvas.dataset.lidar = canvas.dataset.volume = "off";
  let glyphCalls = 0;
  for (const mesh of view.batches)
    mesh.onBeforeRender = () => {
      glyphCalls++;
    };

  const tweenTargets = [canvas, story, clock, pose, u.uBlend, u.uPulse];
  const pointers = new Set<number>();
  let lidar: Points | undefined;
  type Decoration = "lidar" | "volume";
  type Sample = { name: Decoration; times: number[] };
  const remove = { lidar: view.removeLidar, volume: view.removeVolume };
  let sample: Sample | undefined;
  // The haze is drawn only while someone has it turned on, and only on a GPU.
  let hazeWanted = false;
  let hazeTicket = 0;
  let volume: VolumeMesh | undefined;
  let gpu: boolean | undefined;
  let cancelIdle: (() => void) | undefined;
  function press(event: PointerEvent) {
    pointers.add(event.pointerId);
  }
  function release(event: PointerEvent) {
    pointers.delete(event.pointerId);
    scheduleDecoration();
  }
  let tracking = false;
  function startTracking() {
    if (tracking) return;
    tracking = true;
    // Untracked presses are unknown. A click that turned the haze on has already ended.
    pointers.clear();
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
  }
  function stopTracking() {
    tracking = false;
    window.removeEventListener("pointerdown", press, true);
    window.removeEventListener("pointerup", release, true);
    window.removeEventListener("pointercancel", release, true);
  }
  startTracking();

  function ready() {
    // Include delayed tweens and a snap that has not reached its first tick yet.
    return (
      !disposed &&
      canvas.dataset.phase === "settled" &&
      pointers.size === 0 &&
      !gsap.getTweensOf(tweenTargets).some((tween) => tween.progress() < 1)
    );
  }
  function scheduleDecoration() {
    // Measure one new layer at a time. A slow draw can only retire that layer.
    if ((!lidar && !volume) || sample || cancelIdle || !ready()) return;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(attachDecoration, { timeout: 2000 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(attachDecoration, 0);
      cancelIdle = () => window.clearTimeout(id);
    }
  }
  function settleTracking() {
    const loading = canvas.dataset.lidar === "loading" || canvas.dataset.volume === "loading";
    if (!loading) stopTracking();
    else scheduleDecoration();
  }
  function finishLoading(name: Decoration, state: "failed" | "drawn" | "skipped") {
    canvas.dataset[name] = state;
    if (state === "failed") remove[name]();
    // A haze that was asked for and cannot be drawn takes its switch off the page.
    if (name === "volume" && state !== "drawn") controls.onHaze("lost");
    settleTracking();
  }

  function attachDecoration() {
    cancelIdle = undefined;
    // A press or tween can start after the request, even when the timeout fires.
    if ((!lidar && !volume) || sample || !ready()) return;
    // Prefer an available scan. The haze is built before it waits here.
    const name = lidar ? "lidar" : "volume";
    const object = lidar ?? volume!;
    lidar = undefined;
    if (name === "volume") volume = undefined;
    watchShaders();
    try {
      gl.compile(object, camera, scene);
      const added =
        !shaderFailed &&
        (object instanceof Points ? view.addLidar(object) : view.addVolume(object));
      if (!added) throw Error("The layer could not be added");
    } catch {
      unwatchShaders?.();
      return finishLoading(name, "failed");
    }
    sample = { name, times: [] };
    finishLoading(name, "drawn");
    repaint();
    if (name === "lidar") controls.onLidarLoaded();
  }

  // three.js reports a shader that fails to compile or link through renderer.debug and
  // never throws. Listen from a layer's compile until its sampled draws end.
  let shaderFailed = false;
  let unwatchShaders: (() => void) | undefined;
  function watchShaders() {
    unwatchShaders?.();
    const { debug } = gl;
    const previous = debug.onShaderError;
    shaderFailed = false;
    debug.onShaderError = (context, program, vertex, fragment) => {
      shaderFailed = true;
      previous?.(context, program, vertex, fragment);
    };
    unwatchShaders = () => {
      debug.onShaderError = previous;
      unwatchShaders = undefined;
    };
  }
  /** Takes away a layer whose shader failed during its sampled draws. */
  function dropBroken(name: Decoration) {
    sample = undefined;
    unwatchShaders?.();
    if (name === "lidar") controls.onLidarRemoved();
    finishLoading(name, "failed");
    repaint();
  }

  function recordDraw({ name, times }: Sample, elapsed: number) {
    times.push(elapsed);
    // This view renders on demand. Finish sampling before the next interaction.
    if (times.length < 4) return repaint();
    sample = undefined;
    unwatchShaders?.();
    times.sort((a, b) => a - b);
    if ((times[1] + times[2]) / 2 > 24) {
      remove[name]();
      canvas.dataset[name] = "dropped";
      repaint();
      if (name === "lidar") controls.onLidarRemoved();
      else controls.onHaze("lost");
    }
    settleTracking();
  }

  function loadVolume() {
    if (!gpu || rows.length < 3) return finishLoading("volume", "skipped");
    canvas.dataset.volume = "loading";
    startTracking();
    const ticket = hazeTicket;
    const current = () => !disposed && hazeWanted && ticket === hazeTicket;
    view.prepareVolume(current).then(
      (mesh) => {
        if (!current()) return;
        if (!mesh) return finishLoading("volume", "skipped");
        volume = mesh;
        scheduleDecoration();
      },
      () => {
        if (current()) finishLoading("volume", "failed");
      },
    );
  }
  /** Turns the crash-density haze on or off. It waits for the first frame to know the GPU. */
  function haze(on: boolean) {
    if (disposed || on === hazeWanted) return;
    hazeWanted = on;
    hazeTicket++;
    volume = undefined;
    if (on) {
      if (gpu !== undefined) loadVolume();
      return;
    }
    if (sample?.name === "volume") {
      sample = undefined;
      unwatchShaders?.();
    }
    view.removeVolume();
    // Keep "skipped", "failed" or "dropped": they say why the haze is gone.
    if (["loading", "drawn"].includes(canvas.dataset.volume!)) canvas.dataset.volume = "off";
    repaint();
    settleTracking();
  }

  let skipped = false;
  window.addEventListener("pointerdown", stopIntro, true);
  window.addEventListener("keydown", stopIntro, true);
  function stopIntro() {
    if (!warm) {
      skipped = true;
      settle();
      return;
    }
    intro?.progress(1);
  }
  function settle() {
    pose.tilt = 1;
    u.uRise.value = 1;
    u.uSweep.value = HEIGHT;
    canvas.dataset.phase = "settled";
    window.removeEventListener("pointerdown", stopIntro, true);
    window.removeEventListener("keydown", stopIntro, true);
    repaint();
    scheduleDecoration();
  }
  function start() {
    select(pendingKey);
    if (skipped) {
      canvas.style.opacity = "1";
      return;
    }
    if (reduced()) {
      settle();
      gsap.to(canvas, { opacity: 1, duration: 0.2, onComplete: scheduleDecoration });
      return;
    }
    canvas.style.opacity = "1";
    canvas.dataset.phase = "tilting";

    const endTilt = motion("machine.tilt"),
      endSweep = motion("time.sweep");
    let endRise: (() => void) | undefined;
    intro = gsap.timeline({
      onUpdate: repaint,
      onComplete: () => {
        endTilt();
        settle();
      },
    });
    intro
      .to(pose, { tilt: 1, duration: 1.2, ease: "power3.inOut" }, 0)
      .to(
        u.uRise,
        {
          value: 1,
          duration: 0.9,
          ease: "none",
          onStart: () => {
            endRise = motion("years.rise");
          },
          onComplete: () => endRise?.(),
        },
        0.3,
      )
      .to(u.uSweep, { value: HEIGHT, duration: 0.8, ease: "power2.out", onComplete: endSweep }, 0);
  }

  function select(key?: string) {
    pendingKey = key;
    if (!warm || !view.select(key)) return;
    controls.labels.replaceChildren();
    labels = view.stacks(key).map(stackLabel);
    gsap.killTweensOf(u.uBlend);
    if (reduced()) u.uBlend.value = 1;
    else
      animate("pile.light", u.uBlend, {
        value: 1,
        duration: 0.35,
        ease: (t: number) => 1 - Math.exp(-5 * t) * (1 - t ** 8),
        onUpdate: repaint,
        onComplete: scheduleDecoration,
      });
    repaint();
  }

  async function arrive(key: string | undefined, own: boolean, initial: boolean) {
    const ticket = ++generation;
    gsap.killTweensOf(story);
    scheduleDecoration();
    story.lift = story.opacity = 0;
    repaint();
    if (!key) return;
    let loaded;
    try {
      loaded = await (kernelReady ??= loadKernel());
    } catch (error) {
      kernelReady = undefined;
      if (disposed || ticket !== generation) return;
      throw error;
    }
    if (disposed || ticket !== generation || !view.trace(loaded.kernel, key)) return;
    if ((initial && !own) || reduced()) {
      story.lift = story.opacity = 1;
      repaint();
      return;
    }
    const endRise = motion("trace.rise");
    const end = () => {
      endRise();
      scheduleDecoration();
    };
    gsap.to(story, {
      lift: 1,
      duration: 0.7,
      ease: "power3.out",
      onUpdate: repaint,
      onComplete: own ? undefined : end,
      onInterrupt: end,
    });
    if (own) {
      gsap.to(story, {
        opacity: 1,
        delay: 0.7,
        duration: 0.2,
        onUpdate: repaint,
        onComplete: end,
        onInterrupt: end,
      });
    } else {
      animate("neighbour.arrive", story, {
        opacity: 1,
        duration: 0.3,
        onUpdate: repaint,
        onComplete: scheduleDecoration,
      });
    }
  }

  let displayedMonth = "";
  function showDate() {
    const z = dateZ(axis, clock.time);
    const month = dateText.format(clock.time);
    if (month !== displayedMonth) {
      displayedMonth = month;
      const short = shortDate.format(clock.time).toUpperCase();
      handle.textContent = short;
      range.setAttribute("aria-valuetext", month);
      // The handle moves continuously. The count and marks include the entire named month.
      const d = new Date(clock.time);
      const lastDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
      u.uCut.value = dateZ(axis, lastDay);
      if (controls.readout) {
        const count = rows.reduce((n, row) => n + Number(row.occurredAt <= lastDay), 0);
        // Past the newest record the slider reaches today: say where the records stop.
        const after = lastRecord !== undefined && lastDay >= nextMonth(lastRecord);
        controls.readout.textContent =
          `THROUGH ${short} · ${count} OF ${rows.length}` +
          (after ? ` · LAST RECORD ${shortDate.format(lastRecord).toUpperCase()}` : "");
      }
    }
    handle.dataset.time = String(Math.round(clock.time));
    handle.style.top = 100 - (100 * z) / HEIGHT + "%";
    hideCoveredYears(z);
    range.value = String(Math.round(clock.time));
    repaint();
  }
  // A year label the date handle sits on is hidden, so the two never print over each other.
  let railSpan = 0;
  function hideCoveredYears(z: number) {
    for (const el of rail.querySelectorAll<HTMLElement>("[data-year]")) {
      const yearZ = dateZ(axis, Date.UTC(Number(el.dataset.year), 0));
      const apartPx = (Math.abs(yearZ - z) / HEIGHT) * railSpan;
      el.style.visibility = railSpan > 0 && apartPx < HANDLE_CLEAR_PX ? "hidden" : "";
    }
  }
  function scrub(ms: number, snap: boolean) {
    stopIntro();
    jump?.kill();
    jump = undefined;
    gsap.killTweensOf(clock);
    if (!reduced()) {
      target = undefined;
      pose.pan = 0;
    }
    u.uPulse.value = 0;
    handle.dataset.snapped = "false";
    clock.time = Math.max(axis.start, Math.min(axis.end, ms));
    const done = () => {
      handle.dataset.snapped = "true";
      showDate();
      scheduleDecoration();
    };
    if (!snap) {
      showDate();
      scheduleDecoration();
      return;
    }
    const time = monthSnap(axis, clock.time);
    if (reduced()) {
      clock.time = time;
      done();
      return;
    }
    animate("date.scrub", clock, {
      time,
      duration: 0.16,
      ease: "power2.out",
      onUpdate: showDate,
      onComplete: done,
    });
  }
  function focus(g: Glyph) {
    stopIntro();
    jump?.kill();
    gsap.killTweensOf([clock, u.uPulse]);
    select(g.key);
    u.uFocus.value = rows.indexOf(g);
    u.uPulse.value = 1;
    if (reduced()) {
      clock.time = g.occurredAt;
      showDate();
      return;
    }
    target = new Vector3(g.x, g.y, g.z);
    pose.pan = 0;
    const before = clock.time;
    jump = animate("record.jump", pose, {
      pan: 1,
      duration: 0.42,
      ease: "power2.inOut",
      onUpdate: () => {
        clock.time = before + (g.occurredAt - before) * pose.pan;
        showDate();
      },
      onComplete: () => {
        clock.time = g.occurredAt;
        showDate();
        gsap.to(u.uPulse, {
          value: 0,
          duration: 0.3,
          onUpdate: repaint,
          onComplete: scheduleDecoration,
        });
      },
    });
  }
  showDate();
  const stop = onMotionChange(() => {
    if (!reduced()) return;
    stopIntro();
    // Finish the date change without advancing the camera, even halfway through a jump.
    const pan = pose.pan;
    jump?.progress(1);
    jump = undefined;
    pose.pan = pan;
    for (const tween of gsap.getTweensOf([story, clock, u.uBlend, u.uPulse])) tween.progress(1);
    repaint();
  });

  function frame(width: number, height: number) {
    if (disposed || !(camera instanceof OrthographicCamera)) return;
    const span = fit(camera, width, height, pose.tilt, target, pose.pan);
    u.uZoom.value = camera.zoom;
    u.uPixelRatio.value = gl.getPixelRatio();
    const center = new Vector3(0, 0, u.uCut.value).project(camera);
    const gap = ((1 + center.x) * width) / 2 - 40 * camera.zoom;
    handle.style.setProperty("--leader", Math.max(0, gap) + "px");
    rail.style.height = span + "px";
    if (span !== railSpan) {
      railSpan = span;
      hideCoveredYears(dateZ(axis, clock.time));
    }
    rail.style.visibility = span > 1 ? "visible" : "hidden";
    // Project the last visible mark again after a scrub, resize or record jump.
    const placed: { x: number; y: number }[] = [];
    for (const { label, stack, point } of labels) {
      const next = stack.findIndex((g) => g.z > u.uCut.value);
      const count = next < 0 ? stack.length : next;
      label.hidden = u.uRise.value < 1 || count <= STACK_LIMIT;
      if (label.hidden) continue;
      const top = stack[count - 1];
      point.set(top.x, top.y, top.z).project(camera);
      const x = Math.max(76, Math.min(width - 76, ((1 + point.x) * width) / 2));
      const anchor = ((1 - point.y) * height) / 2;
      let y = Math.max(0, anchor - 32);
      // Nearby stacks can project onto the same few pixels.
      const nearby = placed.filter((p) => Math.abs(x - p.x) < 152).sort((a, b) => b.y - a.y);
      for (const p of nearby) {
        if (Math.abs(y - p.y) < 21) y = p.y - 22;
      }
      if (y < 0) y = nearby[0].y + 22;
      placed.push({ x, y });
      label.style.left = x + "px";
      label.style.top = y + "px";
      // A stack is a display group: glyphs close enough to share a mark in the phone-width 2D drawing.
      label.textContent = count + " STACKED HERE";
    }
    if (target && pose.pan === 1) {
      const p = target.clone().project(camera);
      canvas.dataset.target = [p.x, p.y].join(",");
    } else delete canvas.dataset.target;
    slab.position.z = Math.min(dateZ(axis, clock.time), u.uSweep.value) * u.uRise.value;
    stem.visible = arrow.visible = tip.visible = clock.time >= axis.end;
    stem.scale.y = HEIGHT * story.lift;
    stem.position.z = stem.scale.y / 2;
    stem.material.opacity = story.lift;
    tip.material.opacity = arrow.material.opacity = story.opacity;
    glyphCalls = 0;
    const startDraw = sample ? performance.now() : 0;
    gl.render(scene, camera);
    if (sample) {
      // gl.render returns once the commands are sent. Reading one pixel back waits for the
      // GPU to finish them, so the cost counts GPU work too. Only the four sampled frames wait.
      const context = gl.getContext();
      context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, onePixel);
      if (shaderFailed) dropBroken(sample.name);
      else recordDraw(sample, performance.now() - startDraw);
    }
    canvas.dataset.frames = String(++frames);
    canvas.dataset.calls = String(gl.info.render.calls);
    canvas.dataset.glyphCalls = String(glyphCalls);
    if (frames === 1) {
      mark("machine.warm");
      repaint();
      const context = gl.getContext();
      const debug = context.getExtension("WEBGL_debug_renderer_info");
      const renderer = context.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER);
      if (isSoftwareRenderer(renderer)) {
        gpu = false;
        canvas.dataset.lidar = canvas.dataset.volume = "skipped";
        if (hazeWanted) controls.onHaze("lost");
        return stopTracking();
      }
      gpu = true;
      canvas.dataset.lidar = "loading";
      // The haze switch appears only where a haze can be drawn.
      if (rows.length >= 3) controls.onHaze("ready");
      if (hazeWanted) loadVolume();
      void view.prepareLidar().then((points) => {
        if (disposed) return;
        if (!points) return finishLoading("lidar", "failed");
        lidar = points;
        scheduleDecoration();
      });
    } else if (!warm) {
      warm = true;
      start();
    }
  }

  function dispose() {
    disposed = true;
    canvas.dataset.lidar = canvas.dataset.volume = "off";
    cancelIdle?.();
    volume = lidar = undefined;
    sample = undefined;
    unwatchShaders?.();
    stopTracking();
    stop();
    window.removeEventListener("pointerdown", stopIntro, true);
    window.removeEventListener("keydown", stopIntro, true);
    intro?.kill();
    gsap.killTweensOf(tweenTargets);
    scene.remove(group);
    controls.labels.replaceChildren();
    view.dispose();
  }
  return { frame, focus, scrub, select, arrive, haze, dispose };
}
export type Driver = ReturnType<typeof driver>;

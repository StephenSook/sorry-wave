import { gsap } from "gsap";
import { OrthographicCamera, Vector3 } from "three";
import type { RootState } from "@react-three/fiber";
import { loadKernel } from "../kernel/load";
import { motionMode, onMotionChange } from "../prefs/motion";
import { fit } from "./camera";
import { dateZ, HEIGHT, monthSnap, type Glyph, type Axis } from "./glyphs";
import { animate, mark, motion } from "./motion";
import { buildScene } from "./scene";

const dateText = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
export type Controls = { handle: HTMLDivElement; range: HTMLInputElement; rail: HTMLDivElement };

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
  let glyphCalls = 0;
  for (const mesh of view.batches)
    mesh.onBeforeRender = () => {
      glyphCalls++;
    };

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
  }
  function start() {
    select(pendingKey);
    if (skipped) {
      canvas.style.opacity = "1";
      return;
    }
    if (reduced()) {
      settle();
      gsap.to(canvas, { opacity: 1, duration: 0.2 });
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
    gsap.killTweensOf(u.uBlend);
    if (reduced()) u.uBlend.value = 1;
    else
      animate("pile.light", u.uBlend, {
        value: 1,
        duration: 0.35,
        ease: (t: number) => 1 - Math.exp(-5 * t) * (1 - t ** 8),
        onUpdate: repaint,
      });
    repaint();
  }

  async function arrive(key: string | undefined, own: boolean, initial: boolean) {
    const ticket = ++generation;
    gsap.killTweensOf(story);
    story.lift = story.opacity = 0;
    repaint();
    if (!key) return;
    const { kernel } = await (kernelReady ??= loadKernel());
    if (disposed || ticket !== generation || !view.trace(kernel, key)) return;
    if ((initial && !own) || reduced()) {
      story.lift = story.opacity = 1;
      repaint();
      return;
    }
    const end = motion("trace.rise");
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
      animate("neighbour.arrive", story, { opacity: 1, duration: 0.3, onUpdate: repaint });
    }
  }

  function showDate() {
    const z = dateZ(axis, clock.time);
    u.uCut.value = z;
    slab.position.z = z;
    const month = dateText.format(clock.time);
    handle.textContent = month;
    handle.dataset.time = String(Math.round(clock.time));
    handle.style.top = 100 - (100 * z) / HEIGHT + "%";
    range.value = String(Math.round(clock.time));
    range.setAttribute("aria-valuetext", month);
    repaint();
  }
  function scrub(ms: number, snap: boolean) {
    stopIntro();
    jump?.kill();
    gsap.killTweensOf(clock);
    target = undefined;
    pose.pan = 0;
    u.uPulse.value = 0;
    handle.dataset.snapped = "false";
    clock.time = Math.max(axis.start, Math.min(axis.end, ms));
    const done = () => {
      handle.dataset.snapped = "true";
      showDate();
    };
    if (!snap) {
      showDate();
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
    target = new Vector3(g.x, g.y, g.z);
    pose.pan = 0;
    u.uFocus.value = rows.indexOf(g);
    u.uPulse.value = 1;
    if (reduced()) {
      clock.time = g.occurredAt;
      showDate();
      return;
    }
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
        gsap.to(u.uPulse, { value: 0, duration: 0.3, onUpdate: repaint });
      },
    });
  }
  showDate();
  const stop = onMotionChange(() => {
    if (!reduced()) return;
    stopIntro();
    jump?.progress(1);
    for (const tween of gsap.getTweensOf([story, clock, u.uBlend, u.uPulse])) tween.progress(1);
    repaint();
  });

  function frame(width: number, height: number) {
    if (!(camera instanceof OrthographicCamera)) return;
    const span = fit(camera, width, height, pose.tilt, target, pose.pan);
    rail.style.height = span + "px";
    rail.style.visibility = span > 1 ? "visible" : "hidden";
    if (target && pose.pan === 1) {
      const p = target.clone().project(camera);
      canvas.dataset.target = [p.x, p.y].join(",");
    } else delete canvas.dataset.target;
    slab.position.z = Math.min(u.uCut.value, u.uSweep.value) * u.uRise.value;
    stem.visible = arrow.visible = tip.visible = clock.time >= axis.end;
    stem.scale.y = HEIGHT * story.lift;
    stem.position.z = stem.scale.y / 2;
    stem.material.opacity = story.lift;
    tip.material.opacity = arrow.material.opacity = story.opacity;
    glyphCalls = 0;
    gl.render(scene, camera);
    canvas.dataset.frames = String(++frames);
    canvas.dataset.calls = String(gl.info.render.calls);
    canvas.dataset.glyphCalls = String(glyphCalls);
    if (frames === 1) {
      mark("machine.warm");
      repaint();
    } else if (!warm) {
      warm = true;
      start();
    }
  }

  function dispose() {
    disposed = true;
    stop();
    window.removeEventListener("pointerdown", stopIntro, true);
    window.removeEventListener("keydown", stopIntro, true);
    intro?.kill();
    gsap.killTweensOf([canvas, story, clock, pose, u.uBlend, u.uPulse]);
    scene.remove(group);
    view.dispose();
  }
  return { frame, focus, scrub, select, arrive, dispose };
}
export type Driver = ReturnType<typeof driver>;

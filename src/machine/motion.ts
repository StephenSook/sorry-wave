import { gsap } from "gsap";
import { motionEnd, motionStart } from "../motion/probe";

export function mark(name: string) {
  performance.mark(name);
}

// Every named motion goes into the page's one probe (window.__corner.motion), the same list
// the 2D corner uses, so the live tests read 2D and 3D motions in one place.
export function motion(name: string) {
  const entry = motionStart(name);
  mark(name + ":start");
  return () => {
    if (entry.endedAt !== null) return;
    motionEnd(entry);
    mark(name + ":end");
  };
}

export function animate(name: string, target: object, vars: gsap.TweenVars) {
  const finish = motion(name);
  return gsap.to(target, {
    ...vars,
    onInterrupt: finish,
    onComplete: () => {
      finish();
      vars.onComplete?.();
    },
  });
}

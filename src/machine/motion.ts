import { gsap } from "gsap";

export function mark(name: string) {
  performance.mark(name);
}

export function motion(name: string) {
  const start = performance.now();
  mark(name + ":start");
  const host = window as Window & {
    __corner?: { motion?: { name: string; start: number; end: number; duration: number }[] };
  };
  const registry = ((host.__corner ??= {}).motion ??= []);
  const entry = { name, start, end: 0, duration: 0 };
  if (Array.isArray(registry)) registry.push(entry);
  return () => {
    if (entry.end) return;
    entry.end = performance.now();
    entry.duration = entry.end - start;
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

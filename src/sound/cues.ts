// Start and end pitch (Hz), duration (seconds), peak gain.
const tones = {
  tick: [880, 880, 0.065, 0.035],
  land: [392, 294, 0.15, 0.08],
  match: [587, 880, 0.2, 0.07],
  error: [330, 220, 0.18, 0.06],
} as const;

let context: AudioContext | undefined;
let lastTick = -Infinity;
const playing = new Set<OscillatorNode>();
const mutes = new Set<symbol>();

function silence() {
  for (const tone of playing) tone.stop();
  playing.clear();
}

/** Each microphone or replay releases only its own mute, even across a toggle. */
export function muteSound() {
  const key = Symbol();
  mutes.add(key);
  silence();
  return () => {
    mutes.delete(key);
  };
}

function visibilityChanged() {
  if (!context) return;
  if (document.hidden) silence();
  const change = document.hidden ? context.suspend() : context.resume();
  // A browser may deny playback. Never queue a cue to retry later.
  void change.catch(() => {});
}

/** Only the press that turns sound on may call this, even with a saved preference. */
export function enableSound(create = () => new AudioContext()) {
  if (context) return;
  try {
    context = create();
  } catch {
    // Sound is optional on browsers without Web Audio.
    return;
  }
  document.addEventListener("visibilitychange", visibilityChanged);
  visibilityChanged();
}

/**
 * A Sound choice saved on an earlier visit cannot start audio by itself: browsers allow it
 * only inside a press. Make the context at the first press or key anywhere on the page.
 */
export function enableOnNextPress(create?: () => AudioContext) {
  const events = ["pointerdown", "keydown"] as const;
  const stop = () => {
    for (const name of events) document.removeEventListener(name, start, true);
  };
  function start() {
    stop();
    enableSound(create);
  }
  if (context) return () => {};
  for (const name of events) document.addEventListener(name, start, true);
  return stop;
}

export function disableSound() {
  document.removeEventListener("visibilitychange", visibilityChanged);
  silence();
  void context?.close().catch(() => {});
  context = undefined;
  lastTick = -Infinity;
}

export function play(cue: keyof typeof tones) {
  if (!context || mutes.size || document.hidden || context.state === "suspended") return;
  if (cue === "tick") {
    const now = performance.now();
    if (now - lastTick < 120) return;
    lastTick = now;
  }

  const [from, to, duration, peak] = tones[cue];
  const start = context.currentTime;
  const end = start + duration;
  const tone = context.createOscillator();
  const envelope = context.createGain();
  tone.type = "sine";
  tone.frequency.setValueAtTime(from, start);
  tone.frequency.linearRampToValueAtTime(to, start + duration / 2);
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(peak, start + 0.008);
  envelope.gain.linearRampToValueAtTime(0, end);
  tone.connect(envelope);
  envelope.connect(context.destination);
  tone.onended = () => playing.delete(tone);
  playing.add(tone);
  tone.start(start);
  tone.stop(end);
}

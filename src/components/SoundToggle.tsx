import { useEffect } from "react";
import { useSound } from "../prefs/sound";
import { enableOnNextPress, enableSound } from "../sound/cues";
import { listenForLandings } from "../sound/signals";
import { STATE_WORD, TOGGLE, stateWord } from "./toggleStyle";

const BARS_ON = [5, 11, 15, 9, 4];

/** Five bars: a waveform when sound is on, a flat line when it is off. */
function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`size-5 shrink-0 ${stateWord(on)}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {BARS_ON.map((height, i) => {
        const half = (on ? height : 3) / 2;
        const x = 3 + i * 3.5;
        return <line key={x} x1={x} x2={x} y1={10 - half} y2={10 + half} />;
      })}
    </svg>
  );
}

/** Sound is off until the reader turns it on. The choice is saved on this device. */
export function SoundToggle() {
  const [on, setOn] = useSound();
  useEffect(() => {
    if (!on) return;
    const stopWaiting = enableOnNextPress();
    const stopListening = listenForLandings();
    return () => {
      stopWaiting();
      stopListening();
    };
  }, [on]);
  const toggle = () => {
    if (!on) enableSound();
    setOn(!on);
  };
  return (
    <button type="button" aria-pressed={on} onClick={toggle} className={TOGGLE}>
      <SoundIcon on={on} />
      <span className="sr-only sm:not-sr-only">Sound</span>{" "}
      {/* Part of the name ("Sound Off"): on a phone this word is all that shows (WCAG 2.5.3). */}
      <span className={`min-w-[2.2em] ${STATE_WORD} ${stateWord(on)}`}>{on ? "On" : "Off"}</span>
    </button>
  );
}

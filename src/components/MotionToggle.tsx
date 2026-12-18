import { useMotion } from "../prefs/motion";
import { STATE_WORD, TOGGLE, stateWord } from "./toggleStyle";

/** A block with three trails when motion is full, the block at rest on a line when it is reduced. */
function MotionIcon({ reduced }: { reduced: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`size-5 shrink-0 ${stateWord(reduced)}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {reduced ? (
        <>
          <rect x="7.25" y="5.25" width="5.5" height="5.5" />
          <line x1="3" x2="17" y1="14.75" y2="14.75" />
        </>
      ) : (
        <>
          <rect x="12.25" y="7.25" width="5.5" height="5.5" />
          <line x1="2" x2="9" y1="7.25" y2="7.25" />
          <line x1="4.5" x2="9" y1="10" y2="10" />
          <line x1="2" x2="9" y1="12.75" y2="12.75" />
        </>
      )}
    </svg>
  );
}

/**
 * Starts from the system's reduced-motion setting. The reader can switch it
 * either way, and that choice is saved on this device. Like the sound toggle, its
 * name is the words it shows ("Motion Full", WCAG 2.5.3 label in name), and
 * pressed means on: full motion.
 */
export function MotionToggle() {
  const [mode, setMode] = useMotion();
  const reduced = mode === "reduce";
  return (
    <button
      type="button"
      aria-pressed={!reduced}
      onClick={() => setMode(reduced ? "full" : "reduce")}
      className={TOGGLE}
    >
      <MotionIcon reduced={reduced} />
      <span className="sr-only sm:not-sr-only">Motion</span>{" "}
      {/* Part of the name ("Motion Full"): on a phone this word is all that shows (WCAG 2.5.3). */}
      <span className={`min-w-[5.6em] ${STATE_WORD} ${stateWord(reduced)}`}>
        {reduced ? "Reduced" : "Full"}
      </span>
    </button>
  );
}

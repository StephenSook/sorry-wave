import { viewPercent } from "../corner/geometry";
import type { PlaceLeg } from "../kernel/place";

/** How far out from the centre each leg's button sits, in metres. */
const BUTTON_M = 24;

/**
 * One button on each offered leg of the drawing, to say which street the mover came along.
 * `label` names each for a screen reader, e.g. "From the west on Roosevelt Rd".
 */
export function LegPicker({
  legs,
  choices,
  suggested,
  label,
  onPick,
}: {
  legs: readonly PlaceLeg[];
  choices: readonly string[];
  /** Choices to mark as read from the person's words. They are still only choices. */
  suggested?: readonly string[];
  label: (legId: string) => string;
  onPick: (legId: string) => void;
}) {
  return (
    <div data-testid="leg-picker" className="absolute inset-0">
      {legs
        .filter((leg) => choices.includes(leg.legId))
        .map((leg) => {
          const rad = (leg.bearingDeg * Math.PI) / 180;
          const at = viewPercent(Math.sin(rad) * BUTTON_M, Math.cos(rad) * BUTTON_M);
          return (
            <button
              key={leg.legId}
              type="button"
              aria-label={
                suggested?.includes(leg.legId)
                  ? `${label(leg.legId)}, suggested from your words`
                  : label(leg.legId)
              }
              data-suggested={suggested?.includes(leg.legId) || undefined}
              onClick={() => onPick(leg.legId)}
              className={`pointer-events-auto absolute grid size-11 cursor-pointer place-items-center rounded-full border-2 border-accent transition-colors duration-150 ease-house hover:bg-accent hover:text-on-accent focus-visible:bg-accent focus-visible:text-on-accent ${
                suggested?.includes(leg.legId) ? "bg-accent text-on-accent" : "bg-bg/85 text-accent"
              }`}
              style={{ left: `${at.left}%`, top: `${at.top}%`, transform: "translate(-50%, -50%)" }}
            >
              {/* An arrow pointing in toward the centre, the way the mover was going. */}
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                className="size-5"
                style={{ transform: `rotate(${leg.bearingDeg + 180}deg)` }}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M10 16V4M5 9l5-5 5 5" />
              </svg>
            </button>
          );
        })}
    </div>
  );
}

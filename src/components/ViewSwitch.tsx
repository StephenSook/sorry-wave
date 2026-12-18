import { useId } from "react";

export type CornerView = "now" | "years";

/**
 * "Now | Years" at the top edge of the corner drawing: two radio buttons, so the arrow keys
 * move between them and a screen reader hears one choice of two. Years is disabled, and says
 * why, where the years view cannot be drawn.
 */
export function ViewSwitch({
  view,
  onView,
  yearsAvailable,
}: {
  view: CornerView;
  onView: (view: CornerView) => void;
  yearsAvailable: boolean;
}) {
  const name = useId();
  const options: { value: CornerView; label: string; disabled?: boolean }[] = [
    { value: "now", label: "Now" },
    {
      value: "years",
      label: yearsAvailable ? "Years" : "Years (unavailable)",
      disabled: !yearsAvailable,
    },
  ];
  return (
    <div role="radiogroup" aria-label="View" className="flex">
      {options.map((option) => (
        <label
          key={option.value}
          className="relative inline-flex min-h-11 items-center border border-line px-4 font-display text-label uppercase not-first:-ml-px has-[:checked]:z-10 has-[:checked]:border-accent has-[:checked]:text-accent has-[:disabled]:text-ink-dim has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={view === option.value}
            disabled={option.disabled}
            onChange={() => onView(option.value)}
            // Invisible, over the whole label: the label shows the choice, the radio takes the press.
            className="absolute inset-0 cursor-pointer appearance-none opacity-0 disabled:cursor-default"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

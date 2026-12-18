/**
 * Shared look of the header toggles: a 44px target, an icon, a label and a state word. On a
 * phone the label sits small under the icon, so both toggles fit in the header's one row.
 */
export const TOGGLE =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 px-2.5 font-display text-label uppercase text-ink-dim transition-colors duration-150 ease-house hover:text-ink max-md:flex-col max-md:gap-1 max-md:px-0.5";

/**
 * The label word ("Sound", "Motion"). It is the button's whole name, the same in
 * both states, as a toggle with aria-pressed needs. It shows at every width, so the
 * words a voice-control user sees are the name. On a phone it is small, under the icon.
 */
export const LABEL_WORD = "max-md:text-[0.5625rem] max-md:leading-none max-md:tracking-[0.08em]";

/**
 * The state word. Its text says the state; the accent only adds to it. It is
 * hidden from the name (aria-pressed says the state). On a phone there is room only
 * for the label, so the icon's shape carries the state there.
 */
export const STATE_WORD = "text-left max-md:hidden";

/** Ink when off, accent when on. Used with a word or a shape, never alone. */
export function stateWord(active: boolean): string {
  return active ? "text-accent" : "text-ink";
}

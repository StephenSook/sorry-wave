/** Shared look of the header toggles: a 44px target, an icon, a label and a state word. */
export const TOGGLE =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 px-2 font-display text-label uppercase text-ink-dim transition-colors duration-150 ease-house hover:text-ink sm:gap-2 sm:px-2.5";

/**
 * The label word ("Sound", "Motion"). It is the button's whole name, the same in
 * both states, as a toggle with aria-pressed needs. It shows at every width with
 * room for a word, so the words a voice-control user sees are the name. On the
 * narrowest phones only the icon shows.
 */
export const LABEL_WORD = "max-[24rem]:sr-only";

/**
 * The state word. Its text says the state; the accent only adds to it. It is
 * hidden from the name (aria-pressed says the state), and on phones there is room
 * only for the label, so the icon's shape carries the state there.
 */
export const STATE_WORD = "text-left max-sm:hidden";

/** Ink when off, accent when on. Used with a word or a shape, never alone. */
export function stateWord(active: boolean): string {
  return active ? "text-accent" : "text-ink";
}

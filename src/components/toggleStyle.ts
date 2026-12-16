/** Shared look of the header toggles: a 44px target, an icon, a label and a state word. */
export const TOGGLE =
  "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 px-2 font-display text-label uppercase text-ink-dim transition-colors duration-150 ease-house hover:text-ink sm:gap-2 sm:px-2.5";

/**
 * The state word. Its text says the state; the accent only adds to it. On the
 * narrowest phones there is no room for the word, and the icon's shape carries
 * the state instead.
 */
export const STATE_WORD = "text-left max-[24rem]:hidden";

/** Ink when off, accent when on. Used with a word or a shape, never alone. */
export function stateWord(active: boolean): string {
  return active ? "text-accent" : "text-ink";
}

/**
 * True when focus is in a field the person types or chooses in, and the field is still shown. A
 * new step of the loop must not take focus away from there: the words may come from the mic while
 * they type. A field that was hidden (the typing box while the words are checked) does not count,
 * since nobody can type in it.
 */
export function typing(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches("input, textarea, select")) &&
    active.closest("[hidden]") === null &&
    (active.checkVisibility?.() ?? true)
  );
}

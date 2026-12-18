/**
 * True when focus is in a field the person types or chooses in. A new step of the loop must not
 * take focus away from there: the words may come from the mic while they type.
 */
export function typing(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches("input, textarea, select"))
  );
}

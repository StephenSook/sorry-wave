// The words a corner shows for a crash's collision type. The stored value is the source's own,
// never changed; this only picks the words to display. Georgia values come from GDOT GeoPI
// with a number in front ("03-Rear End"). Any value not in the table, from any source, is
// shown exactly as the source wrote it.

/** Display words for the GDOT collision types found at the two Georgia corners. */
const GDOT_LABELS: ReadonlyMap<string, string> = new Map([
  ["01-Angle", "Angle"],
  ["02-Head On", "Head on"],
  ["03-Rear End", "Rear end"],
  ["04-Sideswipe-Same Direction", "Sideswipe, same direction"],
  ["06-Not A Collision with Motor Vehicle", "Not a collision with a motor vehicle"],
]);

/** The words to show for a collision type: its label, else the value itself. Null stays null. */
export function collisionLabel(value: string | null): string | null {
  if (value === null) return null;
  return GDOT_LABELS.get(value) ?? value;
}

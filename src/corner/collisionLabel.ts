// The words a corner shows for a crash's collision type. The stored value is the source's own,
// never changed; this only picks the words to display. Georgia values come from GDOT's Crash
// Data Dashboard ("Manner of Collision (Crash Level)"). Any value not in the table, from any
// source, is shown exactly as the source wrote it.

/** Display words for every Manner of Collision value in GDOT's Cobb County export. */
const GDOT_LABELS: ReadonlyMap<string, string> = new Map([
  ["Angle Crash", "Angle"],
  ["Angle", "Angle"],
  ["Head On", "Head on"],
  ["Rear End", "Rear end"],
  ["Sideswipe-Same Direction", "Sideswipe, same direction"],
  ["Sideswipe-Opposite Direction", "Sideswipe, opposite direction"],
  ["Not a Collision with Motor Vehicle", "Not a collision with a motor vehicle"],
  ["(None)", "No collision type given"],
]);

/** The words to show for a collision type: its label, else the value itself. Null stays null. */
export function collisionLabel(value: string | null): string | null {
  if (value === null) return null;
  return GDOT_LABELS.get(value) ?? value;
}

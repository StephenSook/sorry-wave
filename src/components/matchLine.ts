/**
 * The line under a MATCH stamp: crash records on file that moved the same way, or neighbors
 * where the corner's records carry no movement.
 */
export function matchLine(count: number, basis: "records" | "neighbours" | undefined): string {
  if (basis !== "neighbours") return `Same way as ${count} on file`;
  return `Same way as ${count} ${count === 1 ? "neighbor" : "neighbors"}`;
}

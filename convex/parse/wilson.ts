/** Wilson score interval for k successes in n trials. No trials leave all proportions possible. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const z2 = z * z;
  const center = k + z2 / 2;
  const margin = z * Math.sqrt(k * (1 - p) + z2 / 4);
  return [k === 0 ? 0 : (center - margin) / (n + z2), k === n ? 1 : (center + margin) / (n + z2)];
}

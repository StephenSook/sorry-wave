import type { LatLng } from "../../convex/places";
import { MAP } from "./usStates";

/** Where a point lands on the drawn map, in its pixels. */
export function project({ latitude, longitude }: LatLng): { x: number; y: number } {
  return {
    x: (longitude - MAP.lonMin) * MAP.cosLat * MAP.scale,
    y: (MAP.latMax - latitude) * MAP.scale,
  };
}

/** The point under a pixel of the drawn map: the exact inverse of project. */
export function unproject({ x, y }: { x: number; y: number }): LatLng {
  return {
    latitude: MAP.latMax - y / MAP.scale,
    longitude: MAP.lonMin + x / (MAP.cosLat * MAP.scale),
  };
}

/** Keeps a pixel inside the drawing. */
export function clampToMap({ x, y }: { x: number; y: number }) {
  return {
    x: Math.min(MAP.width, Math.max(0, x)),
    y: Math.min(MAP.height, Math.max(0, y)),
  };
}

/** A distance in plain words: metres under a kilometre, else kilometres. */
export function distanceLabel(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

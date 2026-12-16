import type { CornerSlug } from "../routes/corners";
import type { CornerGeometry } from "./geometry";
import chicago from "../../data/corners/chi-halsted-roosevelt.json?url";
import chastain from "../../data/corners/ga-chastain-frey.json?url";
import nyc from "../../data/corners/nyc-atlantic-flatbush.json?url";

// Each corner's road file ships as its own hashed static file (data/corners/<slug>.json), so it
// stays out of the JavaScript and a browser can cache it for good. The records come from Convex.

const FILES: Readonly<Record<CornerSlug, string>> = {
  "ga-chastain-frey": chastain,
  "nyc-atlantic-flatbush": nyc,
  "chi-halsted-roosevelt": chicago,
};

const loads = new Map<CornerSlug, Promise<CornerGeometry>>();

async function fetchGeometry(slug: CornerSlug): Promise<CornerGeometry> {
  const response = await fetch(FILES[slug]);
  if (!response.ok) throw new Error(`corner file for ${slug} answered ${response.status}`);
  const geometry = (await response.json()) as CornerGeometry;
  if (geometry.slug !== slug || !Array.isArray(geometry.roads) || !Array.isArray(geometry.legs)) {
    throw new Error(`corner file for ${slug} is not a corner geometry`);
  }
  return geometry;
}

/** The corner's road file, fetched once per page. A failed fetch is tried again next time. */
export function loadCornerGeometry(slug: CornerSlug): Promise<CornerGeometry> {
  let load = loads.get(slug);
  if (load === undefined) {
    load = fetchGeometry(slug);
    loads.set(slug, load);
    load.catch(() => loads.delete(slug));
  }
  return load;
}

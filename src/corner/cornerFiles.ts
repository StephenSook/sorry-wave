import type { CornerSlug } from "../routes/corners";
import { cornerGeometryProblem, type CornerGeometry } from "./geometry";
import chicago from "../../data/corners/chi-halsted-roosevelt.json?url";
import chastain from "../../data/corners/ga-chastain-frey.json?url";
import skipSpann from "../../data/corners/ga-frey-skipspann.json?url";
import nyc from "../../data/corners/nyc-atlantic-flatbush.json?url";

// Each corner's road file ships as its own hashed static file (data/corners/<slug>.json), so it
// stays out of the JavaScript and a browser can cache it for good. The records come from Convex.

const FILES: Readonly<Record<CornerSlug, string>> = {
  "ga-chastain-frey": chastain,
  "ga-frey-skipspann": skipSpann,
  "nyc-atlantic-flatbush": nyc,
  "chi-halsted-roosevelt": chicago,
};

const loads = new Map<CornerSlug, Promise<CornerGeometry>>();

async function fetchGeometry(slug: CornerSlug): Promise<CornerGeometry> {
  const response = await fetch(FILES[slug]);
  if (!response.ok) throw new Error(`corner file for ${slug} answered ${response.status}`);
  const geometry: unknown = await response.json();
  const problem = cornerGeometryProblem(geometry, slug);
  if (problem !== undefined) throw new Error(`corner file for ${slug}: ${problem}`);
  return geometry as CornerGeometry;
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

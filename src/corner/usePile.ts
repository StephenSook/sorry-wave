import { useQuery } from "convex-helpers/react/cache";
import { api } from "../../convex/_generated/api";

/**
 * How long a corner's pile stays subscribed after the last page that shows it closes. The home
 * page and the corner page both show the pile, so moving from one to the other inside the app
 * reads the copy already held instead of downloading every record again (e2e/pile-cache.spec.ts).
 * The subscription stays live while it waits, so a change to the records still reaches it.
 */
export const PILE_CACHE_MS = 5 * 60_000;

/**
 * The corner and its crash records (corners.pile), through convex-helpers' query cache, which
 * src/main.tsx provides as ConvexQueryCacheProvider with PILE_CACHE_MS.
 */
export function usePile(slug: string) {
  return useQuery(api.corners.pile, { slug });
}

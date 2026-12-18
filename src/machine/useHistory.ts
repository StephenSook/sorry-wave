import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { usePile } from "../corner/usePile";
import type { CornerSlug } from "../routes/corners";

export function useHistory(slug: CornerSlug) {
  const pile = usePile(slug);
  const live = useQuery(api.corners.live, { slug });
  return { pile, live };
}

export type HistoryPile = NonNullable<ReturnType<typeof useHistory>["pile"]> & {
  rowsHidden?: boolean;
};

import { useEffect, useState } from "react";
import type { CornerSlug } from "../routes/corners";
import { loadCornerGeometry } from "./cornerFiles";
import type { CornerGeometry } from "./geometry";

/** The corner's road file, or "failed", or undefined while it loads. */
export function useGeometry(corner: CornerSlug): CornerGeometry | "failed" | undefined {
  const [state, setState] = useState<{ corner: CornerSlug; geometry: CornerGeometry | "failed" }>();
  useEffect(() => {
    let alive = true;
    loadCornerGeometry(corner).then(
      (geometry) => alive && setState({ corner, geometry }),
      () => alive && setState({ corner, geometry: "failed" }),
    );
    return () => {
      alive = false;
    };
  }, [corner]);
  return state?.corner === corner ? state.geometry : undefined;
}

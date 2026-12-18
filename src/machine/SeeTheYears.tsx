import { Component, lazy, Suspense, type ReactNode } from "react";
import type { CornerSlug } from "../routes/corners";
import type { YearsLand } from "./yearsLand";

const Machine = lazy(() => import("./TimeMachine"));

// A chunk load or context failure must never replace the rest of the page.
class ViewBoundary extends Component<{ children: ReactNode; fail: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.fail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The years view of a corner, drawn in the drawing's own frame: its 3D code loads only when
 * the person picks Years. `wide` gives it the page's full width.
 */
export function YearsView({
  corner,
  land,
  wide,
  fail,
}: {
  corner: CornerSlug;
  land: YearsLand | undefined;
  wide: boolean;
  fail: () => void;
}) {
  return (
    <ViewBoundary fail={fail}>
      <Suspense
        fallback={
          // The same square as the drawing, so nothing below jumps while the view loads.
          <p role="status" className="grid aspect-square place-items-center text-body text-ink-dim">
            Loading the years...
          </p>
        }
      >
        <Machine corner={corner} land={land} wide={wide} fail={fail} />
      </Suspense>
    </ViewBoundary>
  );
}

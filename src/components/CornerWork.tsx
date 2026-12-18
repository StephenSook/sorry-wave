import { Component, lazy, Suspense, type ReactNode } from "react";
import type { CornerSlug } from "../routes/corners";
import { Disclosure } from "./Disclosure";

// The rows load as their own chunk, and only once the section is opened.
const Rows = lazy(() => import("./CornerWorkRows"));

// A chunk or query failure stays inside the section; the page keeps everything else.
class RowsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p>This list did not load.</p> : this.props.children;
  }
}

/** "Who is already working on this corner": official agency pages, read by convex/cornerWork.ts. */
export function CornerWork({ corner }: { corner: CornerSlug }) {
  return (
    <Disclosure title="Who is already working on this corner">
      <RowsBoundary>
        <Suspense fallback={null}>
          <Rows corner={corner} />
        </Suspense>
      </RowsBoundary>
    </Disclosure>
  );
}

import type { CornerSlug } from "../corners";
import { Link } from "../Link";
import { paths } from "../match";

const TAB =
  "inline-flex min-h-11 items-center border-b-2 border-transparent font-display text-button text-ink-body uppercase transition-colors duration-150 ease-house hover:text-ink aria-[current=page]:border-accent aria-[current=page]:text-ink";

/** The pages of one corner. */
export function CornerNav({
  corner,
  current,
}: {
  corner: CornerSlug;
  current: "corner" | "stories";
}) {
  return (
    <nav aria-label="This corner" className="flex gap-8 border-b border-line">
      <Link to={paths.corner(corner)} current={current === "corner"} className={`-mb-px ${TAB}`}>
        Corner
      </Link>
      <Link to={paths.stories(corner)} current={current === "stories"} className={`-mb-px ${TAB}`}>
        Stories
      </Link>
    </nav>
  );
}

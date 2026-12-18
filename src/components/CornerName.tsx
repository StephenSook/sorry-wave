import { cornerStreets, type CornerSlug } from "../routes/corners";

/**
 * The "x" between two street names. A screen reader says "ex" for it, so it is hidden from
 * assistive tech and a visually hidden "and" is read in its place.
 */
function Cross({ className }: { className: string }) {
  return (
    <>
      <span aria-hidden="true" className={`normal-case ${className}`}>
        x
      </span>{" "}
      <span className="sr-only">and</span>
    </>
  );
}

/** The two streets with the crossing between them. It shows "<street> x <street>" and reads "and". */
export function CornerName({
  corner,
  cross = "text-accent",
}: {
  corner: CornerSlug;
  cross?: string;
}) {
  const [first, second] = cornerStreets(corner);
  return (
    <>
      {first} <Cross className={cross} /> {second}
    </>
  );
}

/** A corner title from the data, such as "Halsted St x Roosevelt Rd", read the same way. */
export function CornerTitle({ title }: { title: string }) {
  const at = title.indexOf(" x ");
  if (at < 0) return <>{title}</>;
  return (
    <>
      {title.slice(0, at)} <Cross className="" /> {title.slice(at + 3)}
    </>
  );
}

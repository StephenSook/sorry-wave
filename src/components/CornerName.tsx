import { cornerStreets, type CornerSlug } from "../routes/corners";

/** The two streets with the crossing between them. Its text reads "<street> x <street>". */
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
      {first} <span className={`normal-case ${cross}`}>x</span> {second}
    </>
  );
}

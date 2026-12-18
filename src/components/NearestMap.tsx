import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { CORNER_CENTRES, type LatLng } from "../../convex/places";
import { clampToMap, distanceLabel, project, unproject } from "../map/projection";
import { MAP, STATES_PATH } from "../map/usStates";
import { isCornerSlug } from "../routes/corners";
import { Link } from "../routes/Link";
import { paths } from "../routes/match";
import { CornerName } from "./CornerName";

/** Pixels one arrow key moves the pin: half a degree. With Shift, five times that. */
const STEP = MAP.scale / 2;

function Answer({ point }: { point: LatLng }) {
  const nearest = useQuery(api.geo.nearestCorner, point);
  if (nearest === undefined) return null;
  if (nearest.kind === "none") {
    return <>No corner within {distanceLabel(nearest.withinM)} of that point.</>;
  }
  const slug = nearest.slug;
  return (
    <>
      Nearest:{" "}
      {isCornerSlug(slug) ? (
        <Link to={paths.corner(slug)} className="text-ink underline underline-offset-4">
          <CornerName corner={slug} />
        </Link>
      ) : (
        nearest.title
      )}
      , {distanceLabel(nearest.distanceM)} away.
    </>
  );
}

/**
 * Pick a point on a drawing of the lower 48 states; the nearest corner within reach answers.
 * The point comes only from a tap or the arrow keys: no device location, no place lookup.
 */
export default function NearestMap() {
  const [cursor, setCursor] = useState({ x: MAP.width / 2, y: MAP.height / 2 });
  const [picked, setPicked] = useState<{ x: number; y: number }>();

  function pickAt(pixel: { x: number; y: number }) {
    const at = clampToMap(pixel);
    setCursor(at);
    setPicked(at);
  }

  function onClick(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    pickAt({
      x: ((event.clientX - box.left) / box.width) * MAP.width,
      y: ((event.clientY - box.top) / box.height) * MAP.height,
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? STEP * 5 : STEP;
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (event.key in move) {
      event.preventDefault();
      const [dx, dy] = move[event.key];
      setCursor((c) => clampToMap({ x: c.x + dx, y: c.y + dy }));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pickAt(cursor);
    }
  }

  const point = picked ? unproject(picked) : undefined;
  return (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        tabIndex={0}
        aria-label="Map of the states. Arrow keys move the pin, Enter picks the point."
        onKeyDown={onKeyDown}
        className="group/map border border-line outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <svg
          viewBox={`0 0 ${MAP.width} ${MAP.height}`}
          className="block h-auto w-full cursor-crosshair"
          onClick={onClick}
          aria-hidden="true"
          data-testid="nearest-map"
        >
          <path
            d={STATES_PATH}
            className="fill-panel stroke-kerb"
            strokeWidth={0.75}
            strokeLinejoin="round"
          />
          {Object.entries(CORNER_CENTRES).map(([slug, centre]) => {
            const { x, y } = project(centre);
            return <circle key={slug} cx={x} cy={y} r={5} className="fill-accent" />;
          })}
          <g className="hidden group-focus-visible/map:inline">
            <circle
              cx={cursor.x}
              cy={cursor.y}
              r={9}
              className="fill-none stroke-ink"
              strokeWidth={1.5}
            />
          </g>
          {picked ? (
            <circle
              cx={picked.x}
              cy={picked.y}
              r={7}
              className="fill-none stroke-info"
              strokeWidth={2.5}
              data-testid="picked"
            />
          ) : null}
        </svg>
      </div>
      <p className="min-h-[1.5em] text-body text-ink-body" aria-live="polite">
        {point ? <Answer point={point} /> : "Tap the map to find the nearest corner."}
      </p>
      <p className="text-label text-ink-dim">Map: Natural Earth.</p>
    </div>
  );
}

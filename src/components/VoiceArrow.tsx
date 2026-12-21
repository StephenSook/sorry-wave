import { useEffect, useLayoutEffect, useRef } from "react";
import { arrowParts, ENGINE_LABEL, type ArrowTag, type Segment } from "../corner/arrow";
import { VIEW_HALF_M, viewPercent } from "../corner/geometry";
import type { PlacedMove } from "../kernel/place";
import { lerpArc, playArrowFollow, playArrowLand, type Running } from "../motion/timeline";
import { motionMode } from "../prefs/motion";
import { play } from "../sound/cues";

/** A draft follows words the speech model may still change; solid is settled; landed is saved. */
export type ArrowLook = "draft" | "solid" | "landed";

const H = VIEW_HALF_M;
/** The arrowhead's length and half width, in metres. */
const HEAD_M = 4.5;
const HEAD_HALF_M = 2.6;
const RING_M = 3;

/** The arrowhead at the end of the path, as SVG polygon points (north up). */
function headPoints(arc: readonly number[]): string {
  const n = arc.length;
  if (n < 4) return "";
  const tip = [arc[n - 2], arc[n - 1]];
  const dx = tip[0] - arc[n - 4];
  const dy = tip[1] - arc[n - 3];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const base = [tip[0] - ux * HEAD_M, tip[1] - uy * HEAD_M];
  const pts = [
    tip,
    [base[0] - uy * HEAD_HALF_M, base[1] + ux * HEAD_HALF_M],
    [base[0] + uy * HEAD_HALF_M, base[1] - ux * HEAD_HALF_M],
  ];
  return pts.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(" ");
}

function arcKey(moves: readonly PlacedMove[]): string {
  return moves.map((m) => m.arc.join(",")).join("|");
}

/** Which arrow a move draws: its approach and its exit. */
function moveKey(move: PlacedMove): string {
  return `${move.fromLeg}-${move.toLeg}`;
}

/**
 * Where each next arrow starts. An arrow already on screen starts where it is drawn, so an
 * option the person chooses stays put. Any other takes, in order, the place of an arrow that
 * goes away, so one reading still moves to the next; with none left it grows from its start.
 * When the arrows on screen are a saved telling, `moveLeaving` is false: the next telling is a
 * new one, so none of its arrows moves out of a saved one.
 */
function followStarts(
  shownKeys: readonly string[],
  shownArcs: readonly number[][],
  nextKeys: readonly string[],
  moveLeaving: boolean,
): (number[] | null)[] {
  const leaving = moveLeaving ? shownArcs.filter((_, i) => !nextKeys.includes(shownKeys[i])) : [];
  let next = 0;
  return nextKeys.map((key) => {
    const same = shownKeys.indexOf(key);
    return (same >= 0 ? shownArcs[same] : undefined) ?? leaving[next++] ?? null;
  });
}

/**
 * A person's arrow on the corner, drawn over the records in SVG metres like the roads. It
 * follows each new reading of the words (arrow.follow), and lands (arrow.land) once the account
 * is saved. When the words allow more than one approach it draws each as a draft. Every arrow
 * carries how it was told: voice, typed, tap or a recorded example.
 */
export function VoiceArrow({
  moves,
  look,
  engine,
  litSegments,
}: {
  moves: readonly PlacedMove[];
  look: ArrowLook;
  engine: ArrowTag;
  litSegments?: ReadonlySet<Segment>;
}) {
  const groups = useRef<(SVGGElement | null)[]>([]);
  const arrowRef = useRef<SVGGElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  /** The paths on screen right now, one per arrow, mid-motion included. */
  const shown = useRef<number[][]>([]);
  /** Which arrow each of those paths draws, in the same order. */
  const shownKeys = useRef<string[]>([]);
  /** Whether those paths are a saved telling's, landed. */
  const saved = useRef(false);
  const proxy = useRef({ t: 1 });
  const following = useRef<Running | null>(null);
  /** Counts arrow.follow runs: a frame from an older run draws nothing. */
  const run = useRef(0);
  const landing = useRef<Running | null>(null);
  const key = arcKey(moves);

  const draw = (i: number, arc: number[]) => {
    const group = groups.current[i];
    if (!group) return;
    const parts = arrowParts(arc);
    group.querySelectorAll("[data-segment]").forEach((path, k) => {
      if (parts[k]) path.setAttribute("d", parts[k].d);
    });
    group.querySelector("[data-head]")?.setAttribute("points", headPoints(arc));
  };

  // arrow.follow: from what is on screen to where the newest reading puts it.
  useLayoutEffect(() => {
    const to = moves.map((m) => m.arc);
    const keys = moves.map(moveKey);
    // A motion still running belongs to the last arrows. From here on its frames draw nothing,
    // so it never paints them into these groups or into `shown`, even for one frame.
    const mine = ++run.current;
    if (to.length === 0 || look === "landed") {
      // Its end still counts as run: the landing puts each arrow at the end of its path.
      following.current?.finish();
      following.current = null;
      shown.current = to.map((a) => [...a]);
      shownKeys.current = keys;
      saved.current = look === "landed";
      shown.current.forEach((arc, i) => draw(i, arc));
      return;
    }
    play("tick");
    // Matched by arrow, not by place in the list: a chosen option must never start its motion
    // from the drawing of the option before it, nor a new telling from the saved arrow.
    const from = followStarts(shownKeys.current, shown.current, keys, !saved.current);
    shownKeys.current = keys;
    saved.current = false;
    const mode = motionMode();
    const step = (t: number) => {
      if (run.current !== mine) return;
      to.forEach((arc, i) => {
        const at = lerpArc(from[i] ?? null, arc, t);
        shown.current[i] = at;
        draw(i, at);
      });
    };
    shown.current = to.map((arc, i) => from[i] ?? lerpArc(null, arc, 0));
    step(mode === "reduce" ? 1 : 0);
    following.current = playArrowFollow(proxy.current, mode, step);
    // The arcs are the dependency: `key` stands for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, look]);

  // arrow.land, once the account is saved.
  useLayoutEffect(() => {
    if (look !== "landed" || !arrowRef.current) return;
    const land = playArrowLand(arrowRef.current, ringRef.current, motionMode());
    landing.current = land;
    return () => {
      landing.current = null;
      land.kill();
    };
  }, [look, key]);

  useEffect(
    () => () => {
      following.current?.kill();
      landing.current?.kill();
    },
    [],
  );

  if (moves.length === 0) return null;
  const first = moves[0];
  const n = first.arc.length;
  // The engine label sits where the approach meets the turn: clear of the street name near the
  // leg's end, and on the person's own line.
  const bend = Math.floor((n / 2 - 1) / 3);
  const tag = viewPercent(first.arc[2 * bend], first.arc[2 * bend + 1]);
  const dashed = look === "draft";

  return (
    <div
      data-testid="voice-arrow"
      data-look={look}
      data-engine={engine}
      data-from-leg={first.fromLeg}
      data-to-leg={first.toLeg}
      data-arrows={moves.length}
      className="pointer-events-none absolute inset-0"
    >
      <svg
        viewBox={`${-H} ${-H} ${2 * H} ${2 * H}`}
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        <g ref={arrowRef} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {moves.map((m, i) => (
            <g
              key={moveKey(m)}
              ref={(el) => {
                groups.current[i] = el;
              }}
              data-testid="arrow-path"
              data-from-leg={m.fromLeg}
              opacity={moves.length > 1 ? 0.7 : 1}
            >
              {arrowParts(m.arc).map((part) => {
                const lit = litSegments?.has(part.segment) === true;
                return (
                  <path
                    key={part.segment}
                    data-segment={part.segment}
                    {...(lit ? { "data-lit": "" } : {})}
                    d={part.d}
                    stroke="var(--color-accent)"
                    strokeWidth={lit ? 5 : 3}
                    vectorEffect="non-scaling-stroke"
                    {...(dashed ? { strokeDasharray: "8 6" } : {})}
                  />
                );
              })}
              <polygon data-head="" points={headPoints(m.arc)} fill="var(--color-accent)" />
            </g>
          ))}
        </g>
        {look === "landed" && (
          <circle
            ref={ringRef}
            data-testid="land-ring"
            cx={first.arc[n - 2]}
            cy={-first.arc[n - 1]}
            r={RING_M}
            stroke="var(--color-accent)"
            strokeWidth="2"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <span
        className="absolute bg-bg/80 px-[0.4em] py-[0.2em] font-display text-label leading-none whitespace-nowrap text-accent uppercase"
        style={{
          left: `${tag.left}%`,
          top: `${tag.top}%`,
          transform: "translate(-50%, -150%)",
        }}
      >
        {ENGINE_LABEL[engine]}
      </span>
    </div>
  );
}

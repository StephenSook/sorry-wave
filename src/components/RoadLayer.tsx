import { useId } from "react";
import type { LegLabel, RoadPath } from "../corner/geometry";
import {
  LABEL_EM_M,
  STREET_LABEL_MAX_PX,
  STREET_LABEL_MIN_PX,
  VIEW_HALF_M,
  viewPercent,
} from "../corner/geometry";

const H = VIEW_HALF_M;
const GRID_STEP_M = 10;
/** Width of the kerb line drawn on each side of a road, in metres. */
const KERB_M = 0.6;
const SCALE_BAR_M = 20;
/** The corner files hold each street out to about this far; past it the roads fade. */
const DATA_REACH_M = 45;
/**
 * Street names are sized to the drawing (one em is LABEL_EM_M metres), within readable bounds.
 * streetLabelBox in geometry.ts works out the same box, so spot counts keep clear of the names.
 */
const LABEL_FONT_SIZE = `clamp(${STREET_LABEL_MIN_PX}px, ${((LABEL_EM_M / (2 * VIEW_HALF_M)) * 100).toFixed(3)}cqi, ${STREET_LABEL_MAX_PX}px)`;

const gridLines = Array.from(
  { length: (2 * H) / GRID_STEP_M - 1 },
  (_, i) => -H + (i + 1) * GRID_STEP_M,
);

/**
 * The corner's streets as a flat plan seen from above, north up: each road a dark carriageway
 * between two kerb lines, on a 10 m grid, with the 40 m circle the records come from. Drawn in
 * SVG, in metres. The intro draws each road along its length (data-road and data-kerb mark the
 * paths it moves).
 */
export function RoadLayer({ roads, radiusM }: { roads: RoadPath[]; radiusM: number }) {
  const fade = `roads-fade-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const far = H * Math.SQRT2;
  return (
    <svg
      viewBox={`${-H} ${-H} ${2 * H} ${2 * H}`}
      className="absolute inset-0 size-full"
      aria-hidden="true"
      data-layer="roads"
    >
      <g data-decor="" stroke="var(--color-grid)" strokeWidth="1" vectorEffect="non-scaling-stroke">
        {gridLines.map((at) => (
          <line key={`v${at}`} x1={at} y1={-H} x2={at} y2={H} vectorEffect="non-scaling-stroke" />
        ))}
        {gridLines.map((at) => (
          <line key={`h${at}`} x1={-H} y1={at} x2={H} y2={at} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
      <defs>
        <radialGradient id={`${fade}-g`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={far}>
          <stop offset={DATA_REACH_M / far} stopColor="#fff" stopOpacity="1" />
          <stop offset={H / far} stopColor="#fff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.2" />
        </radialGradient>
        <mask id={fade} maskUnits="userSpaceOnUse" x={-H} y={-H} width={2 * H} height={2 * H}>
          <rect x={-H} y={-H} width={2 * H} height={2 * H} fill={`url(#${fade}-g)`} />
        </mask>
      </defs>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" mask={`url(#${fade})`}>
        <g stroke="var(--color-kerb)">
          {roads.map((road) => (
            <path
              key={road.key}
              data-kerb={road.key}
              d={road.d}
              strokeWidth={road.widthM + 2 * KERB_M}
            />
          ))}
        </g>
        <g stroke="var(--color-bg)">
          {roads.map((road) => (
            <path key={road.key} data-road={road.key} d={road.d} strokeWidth={road.widthM} />
          ))}
        </g>
      </g>
      <g data-decor="" fill="none" vectorEffect="non-scaling-stroke">
        <circle
          r={radiusM}
          stroke="rgb(255 255 255 / 0.4)"
          strokeWidth="1"
          strokeDasharray="3 5"
          vectorEffect="non-scaling-stroke"
        />
        {/* Dim on purpose: the accent colour is kept for a person's story at this corner. */}
        <path
          data-centre=""
          d="M-2.5 0H2.5M0 -2.5V2.5"
          stroke="var(--color-ink-dim)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={`M${-H + 5} ${H - 7}v2h${SCALE_BAR_M}v-2`}
          stroke="var(--color-ink-dim)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
}

const LABEL =
  "absolute font-display text-label leading-none whitespace-nowrap uppercase select-none";

/**
 * The words on the drawing, in HTML so they stay sharp and readable at any size: each street's
 * name on its road, the circle's radius, the scale bar's length and north.
 */
export function RoadLabels({ labels, radiusM }: { labels: LegLabel[]; radiusM: number }) {
  const radius = viewPercent(radiusM * Math.SQRT1_2, radiusM * Math.SQRT1_2);
  const scale = viewPercent(-H + 5 + SCALE_BAR_M / 2, -H + 7);
  return (
    <div data-decor="" className="pointer-events-none absolute inset-0" aria-hidden="true">
      {labels.map((label) => {
        const at = viewPercent(label.x, label.y);
        return (
          <span
            key={label.legId}
            data-leg={label.legId}
            className={`${LABEL} bg-bg/80 px-[0.35em] py-[0.25em] tracking-[0.12em] text-ink`}
            style={{
              fontSize: LABEL_FONT_SIZE,
              left: `${at.left}%`,
              top: `${at.top}%`,
              transform: `translate(-50%, -50%) rotate(${label.angleDeg}deg)`,
            }}
          >
            {label.text}
          </span>
        );
      })}
      <span
        className={`${LABEL} bg-bg/80 px-1 py-0.5 text-ink-dim`}
        style={{
          left: `${radius.left}%`,
          top: `${radius.top}%`,
          transform: "translate(0.4rem, -100%)",
        }}
      >
        {radiusM} m
      </span>
      <span
        className={`${LABEL} bg-bg/80 px-1 py-0.5 text-ink-dim`}
        style={{
          left: `${scale.left}%`,
          top: `${scale.top}%`,
          transform: "translate(-50%, -140%)",
        }}
      >
        {SCALE_BAR_M} m
      </span>
      <span className={`${LABEL} top-3 right-3 text-ink-dim`}>N ↑</span>
    </div>
  );
}

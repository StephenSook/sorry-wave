// A product stamp: a glyph, a word and an outline style, so no stamp is told apart by
// colour alone. MATCH and FIRST HERE come from the server; the rest from the talk control.

export type StampKind =
  "MATCH" | "FIRST_HERE" | "SAY_WHICH_STREET" | "MIC_BLOCKED" | "BUSY" | "PAUSED";

const WORD: Record<StampKind, string> = {
  MATCH: "Match",
  FIRST_HERE: "First here",
  SAY_WHICH_STREET: "Say which street",
  MIC_BLOCKED: "Mic blocked",
  BUSY: "Busy",
  PAUSED: "Paused",
};

const STYLE: Record<StampKind, string> = {
  MATCH: "border-accent text-accent",
  FIRST_HERE: "border-info text-info",
  SAY_WHICH_STREET:
    "border-accent text-ink bg-[repeating-linear-gradient(135deg,rgb(255_210_31/0.14)_0_4px,transparent_4px_8px)]",
  MIC_BLOCKED: "border-fail text-ink",
  BUSY: "border-dashed border-ink-dim text-ink",
  PAUSED: "border-ink-dim text-ink",
};

/** Two arrows side by side, a plus, a pause, a cross, three dots, a square. */
function Glyph({ kind }: { kind: StampKind }) {
  const shared = {
    "aria-hidden": true,
    viewBox: "0 0 16 16",
    className: "size-4 shrink-0",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
  } as const;
  switch (kind) {
    case "MATCH":
      return (
        <svg {...shared}>
          <path d="M4.5 14V3M2 5.5 4.5 3 7 5.5M11.5 14V3M9 5.5 11.5 3 14 5.5" />
        </svg>
      );
    case "FIRST_HERE":
      return (
        <svg {...shared}>
          <path d="M8 2.5v11M2.5 8h11" />
        </svg>
      );
    case "SAY_WHICH_STREET":
      return (
        <svg {...shared}>
          <path d="M5.5 3v10M10.5 3v10" />
        </svg>
      );
    case "MIC_BLOCKED":
      return (
        <svg {...shared} className="size-4 shrink-0 text-fail">
          <path d="m3 3 10 10M13 3 3 13" />
        </svg>
      );
    case "BUSY":
      return (
        <svg {...shared} fill="currentColor" stroke="none">
          <circle cx="3" cy="8" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="13" cy="8" r="1.5" />
        </svg>
      );
    case "PAUSED":
      return (
        <svg {...shared}>
          <rect x="3.5" y="3.5" width="9" height="9" />
        </svg>
      );
  }
}

export function Stamp({ kind, large = false }: { kind: StampKind; large?: boolean }) {
  const size = large
    ? "max-w-full gap-[0.25em] border-2 px-[0.35em] py-[0.15em] text-[clamp(1.75rem,3.5vw,5rem)] leading-tight font-semibold tracking-wide [&>svg]:size-[0.9em]"
    : "min-h-8 gap-2 border px-2.5 text-label";
  return (
    <span
      data-stamp={kind}
      className={`inline-flex items-center font-display uppercase ${size} ${STYLE[kind]}`}
    >
      <Glyph kind={kind} />
      <span>{WORD[kind]}</span>
    </span>
  );
}

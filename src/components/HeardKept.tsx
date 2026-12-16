import { Fragment, useId, type ReactNode } from "react";
import type { Removed } from "../../convex/parse/scrub";

const KIND_WORD: Record<Removed["kind"], string> = {
  name: "name",
  plate: "plate",
  phone: "phone number",
  time: "time",
  fault: "judgment words",
  vehicle_model: "car model",
};

/** The heard text cut into kept runs and removed spans, in order. Bad spans are skipped. */
function pieces(heard: string, removed: Removed[]) {
  const spans = removed
    .filter(({ span: [s, e] }) => s >= 0 && e <= heard.length && s < e)
    .sort((a, b) => a.span[0] - b.span[0]);
  const out: { text: string; kind?: Removed["kind"] }[] = [];
  let at = 0;
  for (const { kind, span } of spans) {
    const [s, e] = span;
    if (s < at) continue;
    if (s > at) out.push({ text: heard.slice(at, s) });
    out.push({ text: heard.slice(s, e), kind });
    at = e;
  }
  if (at < heard.length) out.push({ text: heard.slice(at) });
  return out;
}

export interface HeardKeptProps {
  /** The words as heard or typed. Shown on this screen only; never saved by this component. */
  heard: string;
  /** What the scrub removed from `heard`, as character spans. */
  removed: Removed[];
  /** What will be kept: the scrubbed text, or a control that edits it. */
  kept: ReactNode;
}

/** What was heard beside what is kept. Side by side on wide screens, stacked on phones. */
export function HeardKept({ heard, removed, kept }: HeardKeptProps) {
  const id = useId();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section role="group" aria-labelledby={`${id}-heard`} className="flex flex-col gap-2">
        <h3 id={`${id}-heard`} className="font-display text-label text-ink-dim uppercase">
          Heard
        </h3>
        <p className="text-body text-ink-body">
          {pieces(heard, removed).map((piece, i) =>
            piece.kind ? (
              <Fragment key={i}>
                <del className="text-ink-dim decoration-fail">{piece.text}</del>
                <span className="sr-only"> (removed: {KIND_WORD[piece.kind]})</span>
              </Fragment>
            ) : (
              <span key={i}>{piece.text}</span>
            ),
          )}
        </p>
      </section>
      <section role="group" aria-labelledby={`${id}-kept`} className="flex flex-col gap-2">
        <h3 id={`${id}-kept`} className="font-display text-label text-accent uppercase">
          Kept
        </h3>
        {typeof kept === "string" ? <p className="text-body text-ink">{kept}</p> : kept}
      </section>
    </div>
  );
}

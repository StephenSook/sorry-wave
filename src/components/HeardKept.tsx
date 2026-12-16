import { Fragment, type ReactNode, type Ref } from "react";
import type { Removed } from "../../convex/parse/scrub";

const KIND_WORD: Record<Removed["kind"], string> = {
  name: "name",
  plate: "plate",
  phone: "phone number",
  time: "time",
  fault: "judgment words",
  vehicle_model: "car model",
};

/** Each scrubbed span becomes one placeholder, even when the span contains spaces.
 * Count gaps outside spans so punctuation and literal "[name]" text stay in place. */
function removalsByWord(heard: string, removed: Removed[]) {
  const byWord = new Map<number, Removed[]>();
  let cursor = 0;
  let index = 0;
  for (const removal of removed) {
    const [start, end] = removal.span;
    if (start < cursor || end > heard.length || start >= end) continue;
    const gap = heard.slice(cursor, start);
    index += (cursor === 0 ? gap.trimStart() : gap).match(/\s+/gu)?.length ?? 0;
    byWord.set(index, [...(byWord.get(index) ?? []), removal]);
    cursor = end;
  }
  return byWord;
}

export interface HeardKeptProps {
  heard: string;
  removed: Removed[];
  kept: string;
  renderWord?: (word: string, index: number) => ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/** One editable sentence. Only the owner sees the original words behind each deletion. */
export function HeardKept({ heard, removed, kept, renderWord, ref }: HeardKeptProps) {
  const byWord = removalsByWord(heard, removed);
  return (
    <div ref={ref} role="group" aria-label="Kept" className="text-body text-ink wrap-anywhere">
      {kept &&
        kept.split(" ").map((word, index) => (
          <Fragment key={index}>
            {index > 0 && " "}
            {byWord.get(index)?.map(({ kind, span: [start, end] }) => (
              <Fragment key={start}>
                <del className="text-ink-dim decoration-fail decoration-2">
                  {heard.slice(start, end)}
                </del>
                <span className="sr-only"> (removed: {KIND_WORD[kind]})</span>{" "}
              </Fragment>
            ))}
            {renderWord ? renderWord(word, index) : word}
          </Fragment>
        ))}
    </div>
  );
}

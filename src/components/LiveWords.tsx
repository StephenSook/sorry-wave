import type { Word } from "../../convex/parse/lexicon";
import type { Segment } from "../corner/arrow";

/**
 * The words heard so far: final words in ink, words the speech model may still change dimmed.
 * A lit word (one that moved the arrow) is underlined and names the part of the arrow it moved.
 */
export function LiveWords({
  words,
  segments,
}: {
  words: readonly Word[];
  segments?: ReadonlyMap<number, Segment>;
}) {
  if (words.length === 0) return null;
  return (
    <p
      data-testid="live-words"
      className="text-[1.125rem] leading-[1.35] font-medium sm:text-[1.25rem]"
    >
      {words.map((word, i) => {
        const segment = segments?.get(i);
        return (
          <span
            key={i}
            {...(segment === undefined ? {} : { "data-segment": segment })}
            className={`${word.word_is_final ? "text-ink" : "text-ink-dim"}${
              segment === undefined
                ? ""
                : " underline decoration-accent decoration-2 underline-offset-4"
            }`}
          >
            {i > 0 && " "}
            {word.text}
          </span>
        );
      })}
    </p>
  );
}

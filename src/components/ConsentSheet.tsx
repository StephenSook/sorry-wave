import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { parseFinal, type Movement } from "../../convex/parse/grammar";
import type { CornerLexicon } from "../../convex/parse/lexicon";
import type { Removed } from "../../convex/parse/scrub";
import { CONSENT_VERSION, type Consent } from "./consent";
import { HeardKept } from "./HeardKept";
import { useSlicedScrub } from "./slicedScrub";
import { typing } from "./typing";

export interface ConsentSheetProps {
  /** The exact text the account was parsed from. */
  heard: string;
  corner: CornerLexicon;
  matchesArrow: (reading: Movement) => boolean;
  /** The room the story is saved in. A judge room's story never joins the public count. */
  kind: "public" | "judge";
  /** Advances only when the server refuses a save of this draft. */
  attempt?: number;
  /**
   * The person pressed Save. `kept` is the exact text to save: the scrub's result less any
   * word they removed. This is the only way anything leaves the sheet.
   */
  onConfirm: (kept: string, consent: Consent) => void;
  /** The person chose not to save. */
  onCancel?: () => void;
  /**
   * Brings the card on screen when it opens and when new words arrive. By default its top goes
   * to the top of the screen. Keep it stable (useCallback): a new one scrolls again.
   */
  reveal?: (card: HTMLElement) => void;
  /** The id of a line the card is read with, such as the match shown before Save. */
  describedBy?: string;
}

interface Draft {
  attempt: number;
  heard: string;
  /** Indexes of removed words, in the order they were removed. */
  gone: number[];
  publicCorner: boolean;
  saved: boolean;
}

const NOTHING_REMOVED: Removed[] = [];

/** The box that shares the story, named for where it would show. */
const SHARE_LABEL = {
  public: "Show it on the public corner",
  judge: "Share it in the judge room, outside the public count",
} as const;

function revealTop(card: HTMLElement) {
  card.scrollIntoView?.({ block: "start" });
}

function fresh(heard: string, attempt: number): Draft {
  return { heard, attempt, gone: [], publicCorner: false, saved: false };
}

/** True when the words read as a movement that gives the confirmed arrow. */
function agrees(
  words: string,
  corner: CornerLexicon,
  matchesArrow: (reading: Movement) => boolean,
): boolean {
  const reading = parseFinal(words, corner);
  return reading.kind === "movement" && matchesArrow(reading);
}

/**
 * Shows the words after one pass of the scrub, which takes out names and other details, and
 * lets the person tap any word to remove it before they save. The server scrubs again until
 * a pass removes nothing, so in rare cases it stores fewer words than shown. Nothing is
 * stored here: the sheet calls onConfirm once, when Save is pressed, and nothing else.
 */
export function ConsentSheet({
  heard,
  corner,
  matchesArrow,
  kind,
  attempt = 0,
  onConfirm,
  onCancel,
  reveal = revealTop,
  describedBy,
}: ConsentSheetProps) {
  const [draft, setDraft] = useState(() => fresh(heard, attempt));
  // The draft already confirmed, so a second press before the re-render cannot save twice.
  const confirmed = useRef<Draft | null>(null);
  const wordList = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const titleId = useId();

  // Bring the card into view when it opens and when new words arrive: by default its top, so
  // Save and Don't save sit above a phone browser's bottom bar (`reveal` may choose another
  // place, such as the drawing above the card). Focus goes to the card too, since it is the
  // next step (WCAG 2.4.3): from the street or turn button that opened it, which is gone, or
  // from the mic button when spoken words open it. Focus stays in a shown field the person is
  // typing or choosing in; the card still scrolls into view.
  useEffect(() => {
    if (card.current) reveal(card.current);
    if (!typing()) card.current?.focus({ preventScroll: true });
  }, [heard, reveal]);

  // New words to check: start over, with nothing removed and nothing saved.
  if (draft.heard !== heard) setDraft(fresh(heard, attempt));
  else if (draft.attempt !== attempt) setDraft({ ...draft, attempt, saved: false });

  // The scrub runs in slices, a pattern or a few at a time (useSlicedScrub): its first run
  // compiles about 70 patterns, the heaviest work on the page while the arrow starts to move,
  // and in one piece it held a frame for over 100 ms on a slow computer. Until it is done the
  // sheet says it is checking and holds Save. The parses below run once per telling and per
  // removal, not on every render.
  const scrubResult = useSlicedScrub(heard, corner);
  const checking = scrubResult === null;
  // Checked, the card has its full height: a `reveal` that measures the card runs again on the
  // finished one. The default only puts the top in place, which the first run did.
  useEffect(() => {
    if (!checking && card.current && reveal !== revealTop) reveal(card.current);
  }, [checking, reveal]);
  const scrubbed = scrubResult?.kept ?? "";
  const removed = scrubResult?.removed ?? NOTHING_REMOVED;
  const tokens = scrubbed === "" ? [] : scrubbed.split(" ");
  const shown = tokens
    .map((word, index) => ({ word, index }))
    .filter(({ index }) => !draft.gone.includes(index));
  const text = shown.map(({ word }) => word).join(" ");

  // The kept words must still give the confirmed arrow. When the scrub alone already took
  // the words that say it (a verb read as a name), the person removed nothing that could
  // matter, so Save is not held back.
  const scrubbedAgrees = useMemo(
    () => agrees(scrubbed, corner, matchesArrow),
    [scrubbed, corner, matchesArrow],
  );
  const keepsMovement = !scrubbedAgrees || agrees(text, corner, matchesArrow);
  const canSave = !checking && !draft.saved && shown.length > 0 && keepsMovement;
  const lastGone = draft.gone.length > 0 ? tokens[draft.gone[draft.gone.length - 1]] : undefined;

  const remove = (index: number, position: number) => {
    flushSync(() => setDraft((d) => (d.saved ? d : { ...d, gone: [...d.gone, index] })));
    // The pressed word is gone: keep focus in the list, on the word that took its place.
    const buttons = wordList.current?.querySelectorAll("button");
    const next =
      buttons && buttons.length > 0 ? buttons[Math.min(position, buttons.length - 1)] : null;
    (next ?? undo.current)?.focus();
  };

  const putBack = () => setDraft((d) => (d.saved ? d : { ...d, gone: d.gone.slice(0, -1) }));

  const save = () => {
    if (!canSave || confirmed.current === draft) return;
    confirmed.current = draft;
    setDraft((d) => ({ ...d, saved: true }));
    onConfirm(text, {
      publicCorner: draft.publicCorner,
      storeWords: true,
      trainingDisclosed: false,
      version: CONSENT_VERSION,
    });
  };

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      className="flex scroll-mt-4 flex-col gap-3 border border-line bg-panel p-4"
    >
      <h2 id={titleId} className="font-display text-title text-ink">
        Check your words
      </h2>
      <p className="text-body text-ink-body">Tap any word to remove it before saving.</p>

      {checking ? (
        <p role="status" className="text-body text-ink-body">
          Checking your words.
        </p>
      ) : (
        <HeardKept
          ref={wordList}
          heard={heard}
          removed={removed}
          kept={scrubbed}
          renderWord={(word, index) =>
            draft.gone.includes(index) ? (
              <>
                <del className="text-ink-dim decoration-fail decoration-2">{word}</del>
                <span className="sr-only"> (removed)</span>
              </>
            ) : (
              <button
                type="button"
                aria-label={`Remove ${word}`}
                disabled={draft.saved}
                onClick={() =>
                  remove(
                    index,
                    shown.findIndex((item) => item.index === index),
                  )
                }
                className="min-h-11 max-w-full cursor-pointer px-0.5 wrap-anywhere decoration-fail decoration-2 hover:line-through disabled:cursor-default disabled:hover:no-underline"
              >
                {word}
              </button>
            )
          }
        />
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
        {lastGone !== undefined && !draft.saved && (
          <button
            ref={undo}
            type="button"
            onClick={putBack}
            className="inline-flex min-h-11 cursor-pointer items-center font-display text-button text-ink-body uppercase hover:text-ink"
          >
            Undo: put back {lastGone}
          </button>
        )}
        {!keepsMovement && (
          <p role="status" className="text-body text-ink-body">
            These words no longer match the arrow.
          </p>
        )}
      </div>

      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body text-ink">
        <input
          type="checkbox"
          checked={draft.publicCorner}
          disabled={draft.saved}
          onChange={(event) => {
            const publicCorner = event.target.checked;
            setDraft((d) => ({ ...d, publicCorner }));
          }}
          className="size-5 accent-accent"
        />
        {SHARE_LABEL[kind]}
      </label>

      <p className="text-body text-ink-dim">We don't store your audio.</p>

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={save}
          disabled={!canSave}
          className="inline-flex min-h-12 cursor-pointer items-center bg-accent px-6 font-display text-button text-on-accent uppercase disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-dim"
        >
          Save
        </button>
        {onCancel && !draft.saved && (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-11 cursor-pointer items-center px-2 font-display text-button text-ink-body uppercase hover:text-ink"
          >
            Don't save
          </button>
        )}
      </div>
    </section>
  );
}

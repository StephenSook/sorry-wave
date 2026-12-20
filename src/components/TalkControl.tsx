import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import type { CornerLexicon } from "../../convex/parse/lexicon";
import { Link } from "../routes/Link";
import { paths } from "../routes/match";
import type { MintResult } from "../../convex/speech";
import type { Segment } from "../corner/arrow";
import { listenForSpeech } from "../sound/signals";
import { startSpeech } from "../speech/stream";
import { LiveWords } from "./LiveWords";
import { matchLine } from "./matchLine";
import { Stamp } from "./Stamp";
import {
  createTalkStore,
  heardWords,
  noticeOf,
  type Notice,
  type TalkHandlers,
  type VoiceStart,
} from "./talk";

/**
 * The match result for the last account, from the server (accounts.add). `basis` says what
 * the count counts: crash records on file, or neighbors where the records carry no movement.
 */
export type ServerStamp =
  { kind: "MATCH"; count: number; basis?: "records" | "neighbours" } | { kind: "FIRST_HERE" };

export interface TalkControlProps {
  disabled?: boolean;
  checking?: boolean;
  corner: CornerLexicon;
  /** Words to prime the speech model with at this corner (speech.keyterms). */
  keyterms: string[];
  /** Mints a streaming token (speech.mintToken with this device's key hash). */
  mint: () => Promise<MintResult>;
  onMovement: TalkHandlers["onMovement"];
  onPartial?: TalkHandlers["onPartial"];
  onStart?: TalkHandlers["onStart"];
  onStop?: TalkHandlers["onStop"];
  /** Called when the person changes the typed words. */
  onTyping?: () => void;
  /** MATCH or FIRST HERE for the last account, once the server has answered. */
  stamp?: ServerStamp;
  /** Starts a voice session. Tests pass a fake; the app uses startSpeech. */
  start?: VoiceStart["start"];
  /** Which part of the arrow each lit word moved, by word index. */
  segments?: ReadonlyMap<number, Segment>;
  screenButton?: ReactNode;
  screenNotice?: string;
  /** Other ways in (tap, a recorded example), shown beside the talk and type buttons. */
  actions?: ReactNode;
  /** A next step shown beside MATCH or FIRST HERE once the server has stamped the story. */
  stampAction?: ReactNode;
  /**
   * A sentence the empty typed box offers to fill in with one press (the judge room's sample),
   * and that Try the sample draws in one press.
   */
  sample?: string;
  /** False while the corner loads: Try the sample waits, since drawing needs the corner. */
  sampleReady?: boolean;
  /** Lets the caller end voice when the person picks one of those other ways in. */
  ref?: Ref<TalkHandle>;
}

export interface TalkHandle {
  /** Ends a voice session that is starting or live. Anything it still sends is ignored. */
  stopVoice(): void;
  /** Moves focus to the line that says what landed ("Same way as 6 on file"). */
  focusNotice(): void;
  /**
   * Moves focus to the start of a new telling: Tell what happened, Type it, or the typed box
   * when voice is off. Given the words of the control that had focus before these controls were
   * rebuilt, it goes back to a shown button or link here with the same words, if there is one
   * (a control whose words changed, like Copied, is not found again).
   */
  focusStart(like?: string | null): void;
}

function serverNotice(stamp: ServerStamp): Notice {
  if (stamp.kind === "FIRST_HERE") return { stamp: "FIRST_HERE", line: "", openTyped: false };
  return { stamp: "MATCH", line: matchLine(stamp.count, stamp.basis), openTyped: false };
}

const STATE_WORD: Partial<Record<string, string>> = {
  connecting: "Starting",
  live: "Listening",
};

/**
 * Tap to talk: one press asks for the microphone and listens, and the session stops by
 * itself at the end of a turn that says what happened. A typed box is always one press
 * away and opens by itself when voice cannot be used. The control reports each Movement
 * through onMovement and writes nothing to the server.
 */
export function TalkControl({
  disabled = false,
  checking = false,
  corner,
  keyterms,
  mint,
  onMovement,
  onPartial,
  onStart,
  onStop,
  onTyping,
  stamp,
  start = startSpeech,
  segments,
  screenButton,
  screenNotice,
  actions,
  stampAction,
  sample,
  sampleReady = true,
  ref,
}: TalkControlProps) {
  const [store] = useState(() =>
    createTalkStore({ corner, onMovement, onPartial, onStart, onStop }),
  );
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [text, setText] = useState("");
  // A new attempt can report its own error. A later land supplies a fresh stamp.
  const [dismissed, setDismissed] = useState<ServerStamp>();
  const inputId = useId();
  const noticeId = useId();
  const describedBy = screenNotice ? noticeId : undefined;
  const sharingNotice = screenNotice && (
    <p id={noticeId} className="text-body text-ink-body">
      {screenNotice}
    </p>
  );

  // In the commit, not after it: a press can land between a commit and its passive effects,
  // and it must reach this render's handlers (a Big screen that just opened is shared).
  useLayoutEffect(() => {
    store.setHandlers({ corner, onMovement, onPartial, onStart, onStop });
  }, [store, corner, onMovement, onPartial, onStart, onStop]);
  useEffect(() => () => store.dispose(), [store]);
  useEffect(() => listenForSpeech(store), [store]);
  const noticeRef = useRef<HTMLDivElement>(null);
  const startRow = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      stopVoice: () => store.stop(),
      focusNotice: () => noticeRef.current?.focus(),
      focusStart: (like) => {
        // Only controls that are shown: focus() on a hidden one does nothing in a browser.
        const shown = (el: HTMLElement) => el.closest("[hidden]") === null;
        const controls = [
          ...(rootRef.current?.querySelectorAll<HTMLElement>("button:enabled, a[href]") ?? []),
        ].filter(shown);
        const buttons = [
          ...(startRow.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []),
        ].filter(shown);
        const field = boxRef.current;
        const box = field && !field.disabled && shown(field) ? field : undefined;
        const targets = [
          like ? controls.find((control) => control.textContent?.trim() === like) : undefined,
          buttons.find((button) => button.dataset.start !== undefined),
          box,
          buttons[0],
        ];
        for (const target of targets) {
          target?.focus();
          if (target && document.activeElement === target) return;
        }
      },
    }),
    [store],
  );

  const status = state.speech.status;
  const listening = status === "connecting" || status === "live";
  const notice = stamp && stamp !== dismissed ? serverNotice(stamp) : noticeOf(state, corner);
  const words = state.landed === "typed" ? [] : heardWords(state.speech);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || !text.trim()) return;
    setDismissed(stamp);
    store.submitTyped(text);
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      <LiveWords words={words} segments={segments} />

      <div
        ref={noticeRef}
        role="status"
        tabIndex={-1}
        className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 outline-offset-4 empty:sr-only"
      >
        {notice?.stamp && <Stamp kind={notice.stamp} />}
        {notice?.line && <span className="text-body text-ink-body">{notice.line}</span>}
        {notice?.stamp && stampAction}
      </div>

      {(state.typed === "closed" || checking) && sharingNotice}
      <div ref={startRow} className="flex flex-wrap items-center gap-2">
        {!state.voiceOff && (
          <button
            type="button"
            disabled={disabled}
            data-start=""
            aria-describedby={describedBy}
            onClick={() => {
              setDismissed(stamp);
              store.press({ start, mint, keyterms });
            }}
            className={`inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border-2 border-accent px-3 font-display text-button tracking-wider uppercase transition-colors duration-150 ease-house max-sm:px-2 max-sm:text-[0.8125rem] max-sm:tracking-normal sm:px-5 ${
              listening ? "text-accent hover:bg-accent/10" : "bg-accent text-on-accent"
            }`}
          >
            <MicGlyph listening={listening} />
            {listening ? "Stop" : "Tell what happened"}
          </button>
        )}
        {screenButton}
        {STATE_WORD[status] && (
          <span className="font-display text-label text-ink-dim uppercase">
            {STATE_WORD[status]}
          </span>
        )}
        {state.typed === "closed" && (
          <button
            type="button"
            disabled={disabled}
            data-start=""
            onClick={() => store.openTyped()}
            className="inline-flex min-h-11 cursor-pointer items-center px-2 font-display text-button text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline"
          >
            Type it
          </button>
        )}
        {sample && state.typed === "closed" && (
          <button
            type="button"
            disabled={disabled || !sampleReady}
            onClick={() => {
              setDismissed(stamp);
              setText(sample);
              onTyping?.();
              store.trySample(sample);
            }}
            className="inline-flex min-h-11 cursor-pointer items-center border border-accent px-4 font-display text-button text-accent uppercase hover:bg-accent hover:text-on-accent disabled:cursor-not-allowed disabled:border-line disabled:text-ink-dim"
          >
            Try the sample
          </button>
        )}
        {actions}
      </div>
      {!state.voiceOff && !listening && (
        <p className="text-micro text-ink-dim">
          Your voice goes to AssemblyAI to become words.{" "}
          <Link to={paths.words()} className="underline underline-offset-4 hover:text-ink">
            Where it goes
          </Link>
        </p>
      )}

      {state.typed !== "closed" && (
        <form hidden={checking} onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor={inputId} className="font-display text-label text-ink-dim uppercase">
            Type what happened
          </label>
          {!checking && sharingNotice}
          <textarea
            ref={boxRef}
            id={inputId}
            aria-describedby={describedBy}
            disabled={disabled}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              onTyping?.();
            }}
            // Focus moves here only when the person asked for the box, never on a fallback.
            autoFocus={state.typed === "asked"}
            rows={3}
            className="w-full resize-y border border-line bg-panel px-3 py-2 text-base text-ink"
          />
          <div className="flex flex-wrap items-start gap-2">
            <button
              type="submit"
              disabled={disabled || text.trim() === ""}
              className="inline-flex min-h-11 cursor-pointer items-center self-start border border-accent px-4 font-display text-button text-accent uppercase disabled:cursor-not-allowed disabled:border-line disabled:text-ink-dim"
            >
              Draw it
            </button>
            {sample && (
              // Once the box has words the chip is hidden but keeps its room, so nothing under
              // it moves under a finger that is about to press again.
              <button
                type="button"
                disabled={disabled || text !== ""}
                aria-hidden={text !== "" || undefined}
                tabIndex={text !== "" ? -1 : undefined}
                style={text !== "" ? { visibility: "hidden" } : undefined}
                onClick={() => {
                  setText(sample);
                  onTyping?.();
                  // The chip leaves with the empty box; focus goes to the words it put there.
                  boxRef.current?.focus();
                }}
                className="min-h-11 min-w-0 flex-1 basis-60 cursor-pointer border border-line px-3 py-2 text-left text-body text-ink-body hover:border-accent hover:text-ink disabled:cursor-not-allowed"
              >
                <span className="font-display text-label text-accent uppercase">
                  Use the sample:
                </span>{" "}
                {sample}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

/** A microphone, or a stop square while listening. */
function MicGlyph({ listening }: { listening: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="size-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {listening ? (
        <rect x="5.5" y="5.5" width="9" height="9" />
      ) : (
        <path d="M10 2.75a2.5 2.5 0 0 1 2.5 2.5v4.5a2.5 2.5 0 0 1-5 0v-4.5A2.5 2.5 0 0 1 10 2.75ZM5 9.5a5 5 0 0 0 10 0M10 14.5v3" />
      )}
    </svg>
  );
}

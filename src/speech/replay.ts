// "Play a real account": a person's recorded account, replayed word by word at the times the
// words were said, so the arrow moves and lands with no microphone. A fixture is a real,
// consented recording's redacted words and times at data/replay/<slug>.json. None ships yet,
// so the button stays hidden: no stand-in recording and no generated speech is ever played as
// an account. The arrow it draws is labelled "Recorded example", and a replay saves nothing.
import type { Word } from "../../convex/parse/lexicon";
import { muteSound } from "../sound/cues";

export interface ReplayWord {
  text: string;
  /** Milliseconds from the start of the recording. */
  start: number;
  end: number;
}

export interface ReplayFixture {
  slug: string;
  words: ReplayWord[];
}

/** Every fixture file, loaded only when played. Empty while no recording is committed. */
const FILES = import.meta.glob<unknown>("/data/replay/*.json", { import: "default" });

function fileFor(slug: string): (() => Promise<unknown>) | undefined {
  return FILES[`/data/replay/${slug}.json`];
}

/** True when this corner has a recorded account to play. */
export function hasReplay(slug: string): boolean {
  return fileFor(slug) !== undefined;
}

/**
 * The fixture, when the value is one: a consented recording for this corner whose words are
 * non-empty text with times that never run backwards. Anything else is refused.
 */
export function parseFixture(value: unknown, slug: string): ReplayFixture | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as { slug?: unknown; consented?: unknown; words?: unknown };
  if (v.slug !== slug || v.consented !== true || !Array.isArray(v.words)) return null;
  if (v.words.length === 0) return null;
  const words: ReplayWord[] = [];
  let last = 0;
  for (const w of v.words as unknown[]) {
    const word = w as Partial<ReplayWord> | null;
    if (typeof word?.text !== "string" || word.text.trim() === "") return null;
    const { start, end } = word;
    if (typeof start !== "number" || typeof end !== "number") return null;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < last || end < start) {
      return null;
    }
    last = end;
    words.push({ text: word.text, start, end });
  }
  return { slug, words };
}

/** Loads and checks this corner's fixture; null when there is none or it does not check out. */
export async function loadReplay(slug: string): Promise<ReplayFixture | null> {
  const file = fileFor(slug);
  return file === undefined ? null : parseFixture(await file(), slug);
}

/** The words as they stood when each one ended, all final: what the replay shows, and when. */
export function replayFrames(fixture: ReplayFixture): { atMs: number; words: Word[] }[] {
  const all: Word[] = fixture.words.map((w) => ({
    text: w.text,
    start: w.start,
    end: w.end,
    confidence: 1,
    word_is_final: true,
  }));
  return all.map((w, i) => ({ atMs: w.end, words: all.slice(0, i + 1) }));
}

/**
 * Plays the fixture: calls `onWords` with the words so far as each word ends, at its real
 * time from now. Resolves true when it played to the end, false when `signal` stopped it.
 */
export function play(
  fixture: ReplayFixture,
  onWords: (words: Word[]) => void,
  signal?: AbortSignal,
): Promise<boolean> {
  const frames = replayFrames(fixture);
  const release = muteSound();
  return new Promise<boolean>((resolve) => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const stop = () => {
      for (const t of timers) clearTimeout(t);
      resolve(false);
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop, { once: true });
    frames.forEach((frame, i) => {
      timers.push(
        setTimeout(() => {
          onWords(frame.words);
          if (i === frames.length - 1) {
            signal?.removeEventListener("abort", stop);
            resolve(true);
          }
        }, frame.atMs),
      );
    });
  }).finally(release);
}

// Fakes for the voice path in component tests: a microphone, the AssemblyAI SDK and a
// token mint. They stand in for the network and the browser only. The real startSpeech
// runs against them, so its order (microphone first, then the token) is what the tests see.
import { LinearResampler, float32ToPcm16 } from "assemblyai/streaming";
import type { StreamingWord, TurnEvent } from "assemblyai/streaming";
import { vi } from "vitest";
import type { MintResult } from "../../convex/speech";
import type { MicCapture, OpenMic, SpeechSdk, Transcriber } from "../speech/stream";

export const OK_MINT: MintResult = {
  ok: true,
  token: "temporary-token",
  expiresInSeconds: 60,
  maxSessionSeconds: 180,
  model: "assemblyai-stt-3-7-realtime",
};

export interface FakeVoice {
  sdk: SpeechSdk;
  openMic: ReturnType<typeof vi.fn<OpenMic>>;
  mint: ReturnType<typeof vi.fn<() => Promise<MintResult>>>;
  /** Every close() the control's session made, with its arguments. */
  closes: unknown[][];
  /** True once a transcriber was made, so a token was used. */
  connected: () => boolean;
  /** Sends a turn as AssemblyAI would. */
  turn: (turn: TurnEvent) => void;
}

/** Words for `text`, 300 ms apart. The first `finalCount` are final (all, by default). */
export function wordsOf(text: string, finalCount = Infinity): StreamingWord[] {
  return text
    .split(" ")
    .filter((w) => w.length > 0)
    .map((w, i) => ({
      text: w,
      start: i * 300,
      end: i * 300 + 250,
      confidence: 0.9,
      word_is_final: i < finalCount,
    }));
}

/** A turn holding `text`. An ended turn has every word final. */
export function turnOf(order: number, text: string, endOfTurn: boolean): TurnEvent {
  return {
    type: "Turn",
    turn_order: order,
    turn_is_formatted: endOfTurn,
    end_of_turn: endOfTurn,
    transcript: text,
    end_of_turn_confidence: endOfTurn ? 0.9 : 0.1,
    words: wordsOf(text, endOfTurn ? Infinity : 0),
  };
}

/**
 * A voice path that works: the microphone opens, a token is minted, the socket opens,
 * and closing it answers with Termination as the server does after Terminate.
 */
export function fakeVoice(options: { micRefused?: boolean } = {}): FakeVoice {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const closes: unknown[][] = [];
  let made = false;
  const transcriber = {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, listener);
    },
    connect: async () => {
      const begin = { type: "Begin" as const, id: "session-1", expires_at: 0 };
      listeners.get("open")?.(begin);
      return begin;
    },
    sendAudio: () => {},
    close: async (...args: unknown[]) => {
      closes.push(args);
      listeners.get("termination")?.({
        type: "Termination",
        audio_duration_seconds: 2,
        session_duration_seconds: 2,
      });
    },
  } as unknown as Transcriber;
  const sdk: SpeechSdk = {
    createTranscriber: () => {
      made = true;
      return transcriber;
    },
    createResampler: (from, to) => new LinearResampler(from, to),
    toPcm16: float32ToPcm16,
  };
  const openMic = vi.fn<OpenMic>(async (): Promise<MicCapture> => {
    if (options.micRefused) {
      throw Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    }
    return { sampleRate: 48_000, close: async () => {} };
  });
  return {
    sdk,
    openMic,
    mint: vi.fn<() => Promise<MintResult>>().mockResolvedValue(OK_MINT),
    closes,
    connected: () => made,
    turn: (turn) => listeners.get("turn")?.(turn),
  };
}

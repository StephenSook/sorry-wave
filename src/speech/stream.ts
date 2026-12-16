// One voice session in the browser: microphone, then a minted token, then AssemblyAI
// streaming. Every event goes to the speech reducer (turns.ts) through `dispatch`.
//
// Order matters for cost. The microphone opens first, so a refused microphone never spends
// a paid token. Audio captured while the socket connects is kept (up to BUFFER_LIMIT_MS)
// and sent once it opens, so the first words are not lost. Stop always sends Terminate.

import type {
  BeginEvent,
  StreamingTranscriberParams,
  TerminationEvent,
  TurnEvent,
} from "assemblyai/streaming";
import type { MintResult } from "../../convex/speech";
import type { BeginMessage, SpeechEvent } from "./turns";

/** AssemblyAI streaming takes 16 kHz mono PCM. */
export const TARGET_RATE = 16_000;
/** Each message carries 100 ms of audio (AssemblyAI accepts 50 to 1000 ms). */
export const CHUNK_SAMPLES = TARGET_RATE / 10;
/** The last message is padded with silence up to 50 ms. */
export const MIN_CHUNK_SAMPLES = TARGET_RATE / 20;
/** Audio kept while the socket connects. Older audio is dropped. */
export const BUFFER_LIMIT_MS = 3_000;
/** How long stop waits for the Termination message. */
export const TERMINATION_TIMEOUT_MS = 3_000;

export interface Resampler {
  process(input: Float32Array): Float32Array;
}

/**
 * Resamples microphone blocks to 16 kHz and cuts them into 100 ms PCM16 messages.
 * Holds the partial tail between calls.
 */
export class PcmChunker {
  #pending = new Float32Array(0);

  constructor(
    private readonly resampler: Resampler,
    private readonly toPcm16: (samples: Float32Array) => ArrayBuffer,
  ) {}

  /** Adds one block and returns every full message it completes. */
  push(block: Float32Array): ArrayBuffer[] {
    const resampled = this.resampler.process(block);
    const joined = new Float32Array(this.#pending.length + resampled.length);
    joined.set(this.#pending);
    joined.set(resampled, this.#pending.length);
    const out: ArrayBuffer[] = [];
    let at = 0;
    for (; at + CHUNK_SAMPLES <= joined.length; at += CHUNK_SAMPLES) {
      out.push(this.toPcm16(joined.subarray(at, at + CHUNK_SAMPLES)));
    }
    this.#pending = joined.slice(at);
    return out;
  }

  /** The tail as one last message padded to 50 ms, or null when nothing is left. */
  flush(): ArrayBuffer | null {
    if (this.#pending.length === 0) return null;
    const last = new Float32Array(Math.max(MIN_CHUNK_SAMPLES, this.#pending.length));
    last.set(this.#pending);
    this.#pending = new Float32Array(0);
    return this.toPcm16(last);
  }
}

export interface MicCapture {
  /** Sample rate of the blocks this capture delivers. */
  sampleRate: number;
  close(): Promise<void>;
}

/** Opens the microphone and calls onBlock with each block of samples. */
export type OpenMic = (onBlock: (block: Float32Array) => void) => Promise<MicCapture>;

/** The parts of the SDK's StreamingTranscriber this file uses. */
export interface Transcriber {
  on(event: "open", listener: (event: BeginEvent) => void): void;
  on(event: "turn", listener: (event: TurnEvent) => void): void;
  on(event: "termination", listener: (event: TerminationEvent) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: (code: number, reason: string) => void): void;
  connect(): Promise<BeginEvent>;
  sendAudio(audio: ArrayBuffer): void;
  close(waitForSessionTermination?: boolean, terminationTimeout?: number): Promise<unknown>;
}

export interface SpeechSdk {
  createTranscriber(params: StreamingTranscriberParams): Transcriber;
  createResampler(sourceRate: number, targetRate: number): Resampler;
  toPcm16(samples: Float32Array): ArrayBuffer;
}

export interface StartSpeech {
  dispatch(event: SpeechEvent): void;
  /** Mints a streaming-only token on the server (convex/speech.ts mintToken). */
  mint(): Promise<MintResult>;
  keyterms: string[];
  openMic?: OpenMic;
  loadSdk?: () => Promise<SpeechSdk>;
}

export interface SpeechSession {
  /** Stops capture, sends the tail and Terminate, and waits for the session to close. */
  stop(): Promise<void>;
}

/** Loads the SDK on first use, so it stays out of the page's first download. */
export async function loadAssemblyAi(): Promise<SpeechSdk> {
  const sdk = await import("assemblyai/streaming");
  return {
    createTranscriber: (params) => new sdk.StreamingTranscriber(params) as unknown as Transcriber,
    createResampler: (from, to) => new sdk.LinearResampler(from, to),
    toPcm16: (samples) => sdk.float32ToPcm16(samples),
  };
}

/** The browser microphone through an AudioWorklet. Rejects when the microphone is refused. */
export const openBrowserMic: OpenMic = async (onBlock) => {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(new URL("./capture.worklet.js", import.meta.url));
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, "sorry-wave-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
    });
    node.port.onmessage = (event: MessageEvent<Float32Array>) => onBlock(event.data);
    source.connect(node);
    return {
      sampleRate: context.sampleRate,
      close: async () => {
        node.port.onmessage = null;
        source.disconnect();
        node.disconnect();
        for (const track of stream.getTracks()) track.stop();
        await context.close();
      },
    };
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    await context.close();
    throw error;
  }
};

function isMicRefusal(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "NotAllowedError" ||
      error.name === "SecurityError" ||
      error.name === "NotFoundError")
  );
}

/**
 * Starts one voice session. Resolves with a handle to stop it, or null when it never
 * started (microphone refused, token refused, SDK or socket failure). In every case the
 * reason has already gone to `dispatch`.
 */
export async function startSpeech(options: StartSpeech): Promise<SpeechSession | null> {
  const { dispatch, mint, keyterms } = options;
  const openMic = options.openMic ?? openBrowserMic;
  const loadSdk = options.loadSdk ?? loadAssemblyAi;
  dispatch({ type: "connecting" });

  let mic: MicCapture | undefined;
  let chunker: PcmChunker | undefined;
  /** The socket, once it is open. Audio before then waits in `early`. */
  const link: { transcriber?: Transcriber } = {};
  let stopped = false;
  const early: ArrayBuffer[] = [];
  const earlyLimit = Math.ceil(BUFFER_LIMIT_MS / 100);

  const onBlock = (block: Float32Array) => {
    if (stopped || !chunker) return;
    for (const chunk of chunker.push(block)) {
      if (link.transcriber) link.transcriber.sendAudio(chunk);
      else {
        early.push(chunk);
        if (early.length > earlyLimit) early.shift();
      }
    }
  };

  let sdk: SpeechSdk;
  try {
    sdk = await loadSdk();
  } catch {
    dispatch({ type: "error", message: "Voice could not load." });
    return null;
  }

  try {
    // Blocks that arrive before openMic resolves (a few milliseconds) have no chunker yet
    // and are dropped.
    mic = await openMic(onBlock);
    chunker = new PcmChunker(sdk.createResampler(mic.sampleRate, TARGET_RATE), sdk.toPcm16);
  } catch (error) {
    dispatch(
      isMicRefusal(error)
        ? { type: "mic_blocked" }
        : { type: "error", message: "The microphone did not start." },
    );
    return null;
  }

  const cleanUp = async () => {
    stopped = true;
    await mic?.close();
  };

  const minted = await mint().catch(() => null);
  if (minted === null) {
    await cleanUp();
    dispatch({ type: "mint_refused", reason: "UPSTREAM" });
    return null;
  }
  if (!minted.ok) {
    await cleanUp();
    dispatch({ type: "mint_refused", reason: minted.reason });
    return null;
  }

  const transcriber = sdk.createTranscriber({
    token: minted.token,
    sampleRate: TARGET_RATE,
    encoding: "pcm_s16le",
    speechModel: minted.model as StreamingTranscriberParams["speechModel"],
    keytermsPrompt: keyterms,
  });
  transcriber.on("open", (begin) => dispatch({ type: "begin", begin: begin as BeginMessage }));
  transcriber.on("turn", (turn) => dispatch({ type: "turn", turn }));
  transcriber.on("termination", (termination) => dispatch({ type: "termination", termination }));
  transcriber.on("error", (error) => dispatch({ type: "error", message: error.message }));
  transcriber.on("close", (code, reason) => dispatch({ type: "close", code, reason }));

  try {
    await transcriber.connect();
  } catch {
    await cleanUp();
    dispatch({ type: "error", message: "Voice could not connect." });
    return null;
  }
  for (const chunk of early.splice(0)) transcriber.sendAudio(chunk);
  link.transcriber = transcriber;

  const session = transcriber;
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      clearTimeout(cap);
      await cleanUp();
      const tail = chunker?.flush();
      if (tail) session.sendAudio(tail);
      // close() sends Terminate while the socket is open, then waits for Termination.
      await session.close(true, TERMINATION_TIMEOUT_MS);
    })();
    return stopping;
  };
  // The server ends the session at the minted cap; stopping first sends a clean Terminate.
  const cap = setTimeout(() => void stop(), Math.max(1, minted.maxSessionSeconds - 2) * 1000);
  return { stop };
}

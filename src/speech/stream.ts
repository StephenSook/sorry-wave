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
import { logger } from "@sentry/react";
import { ALLOWED } from "../telemetry";
import { startVoiceTrace } from "./trace";
import { isModelMismatch, type BeginMessage, type SpeechEvent } from "./turns";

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
/**
 * How long one teardown step may take beyond any wait it asked for itself (the socket's
 * wait for Termination). Closing a microphone or a socket takes milliseconds, but a
 * browser or an SDK can leave a close pending forever. Past this bound the teardown stops
 * waiting, so a failure is still reported and stop() still returns. The microphone's
 * tracks stop before any wait, so its recording light is already off by then.
 */
export const TEARDOWN_STEP_TIMEOUT_MS = 2_000;
/**
 * How long the token mint plus the socket handshake may take before startup gives up.
 * The SDK already bounds one handshake at about 4 s (three 1 s attempts, 0.5 s apart),
 * and a mint is one Convex action making one token request. 10 s covers both on a slow
 * phone network. Past that the person has a live microphone that nothing is listening
 * to, so it is better to release it and say so. The microphone prompt is not timed:
 * a person may take a while to answer it.
 */
export const STARTUP_TIMEOUT_MS = 10_000;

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

/**
 * Opens the microphone and calls onBlock with each block of samples. When `signal`
 * aborts, at any point, the microphone is released at once; during setup that also
 * stops the setup, which then rejects. An implementation may ignore the signal, so the
 * caller still closes any capture it gets back.
 */
export type OpenMic = (
  onBlock: (block: Float32Array) => void,
  signal?: AbortSignal,
) => Promise<MicCapture>;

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
  /**
   * Lets the caller stop before startSpeech resolves (the person taps stop while the
   * token is minting). During startup an abort releases whatever is open, reports
   * `cancelled` and resolves null. Once the session is live, an abort acts like stop().
   */
  signal?: AbortSignal;
  /** A caller measuring later parse or save steps owns finish(). */
  trace?: ReturnType<typeof startVoiceTrace>;
  openMic?: OpenMic;
  loadSdk?: () => Promise<SpeechSdk>;
}

export interface SpeechSession {
  /**
   * Stops capture, sends the tail and Terminate, and waits for the session to close.
   * Safe to call again. It never rejects: a step that fails does not skip the next one.
   */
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
export const openBrowserMic: OpenMic = async (onBlock, signal) => {
  const asked = navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let stream: MediaStream;
  try {
    stream = await untilAborted(asked, signal);
  } catch (error) {
    // Given up while the browser was still asking: a stream granted later is stopped at once.
    if (signal?.aborted) {
      void asked.then(
        (late) => {
          for (const track of late.getTracks()) settleNow(() => track.stop());
        },
        () => {},
      );
    }
    throw error;
  }
  // What has been made so far. close() reads these before setup assigns them.
  const held: { context?: AudioContext; source?: AudioNode; node?: AudioWorkletNode } = {};
  let closing: Promise<void> | undefined;
  /**
   * Releases the microphone, once. Every track stops synchronously, before any wait, so
   * the browser's recording light goes off even if a later step throws or never settles.
   * Each step after that runs on its own.
   */
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      for (const track of stream.getTracks()) settleNow(() => track.stop());
      const { context, source, node } = held;
      if (node) {
        await settle(() => {
          node.port.onmessage = null;
        });
        await settle(() => node.disconnect());
      }
      if (source) await settle(() => source.disconnect());
      if (context && context.state !== "closed") {
        await within(
          settle(() => context.close()),
          TEARDOWN_STEP_TIMEOUT_MS,
        );
      }
    })());
  // Listen as soon as the tracks exist, so an abort stops them at once, even while a
  // setup step below is still waiting (a worklet that never loads).
  signal?.addEventListener("abort", () => void close(), { once: true });
  try {
    // Checked after every wait: the caller may have given up while it ran.
    signal?.throwIfAborted();
    const context = (held.context = new AudioContext());
    await untilAborted(
      context.audioWorklet.addModule(new URL("./capture.worklet.js", import.meta.url)),
      signal,
    );
    signal?.throwIfAborted();
    const source = (held.source = context.createMediaStreamSource(stream));
    const node = (held.node = new AudioWorkletNode(context, "sorry-wave-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
    }));
    node.port.onmessage = (event: MessageEvent<Float32Array>) => onBlock(event.data);
    source.connect(node);
    return { sampleRate: context.sampleRate, close };
  } catch (error) {
    // The tracks are already stopped; a context that never closes must not hide the error.
    await within(close(), TEARDOWN_STEP_TIMEOUT_MS);
    throw error;
  }
};

/**
 * Resolves with the step's value, or rejects with the signal's reason as soon as it aborts,
 * so a setup wait that never settles cannot keep the caller waiting after it gave up.
 */
function untilAborted<T>(step: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return step;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    step.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** Runs one teardown step and swallows its failure, so the steps after it still run. */
async function settle(step: () => unknown): Promise<void> {
  try {
    await step();
  } catch {
    // The session is ending either way and the caller cannot act on a failed close.
    // What matters is that the next step (above all, Terminate) still runs.
  }
}

/** Like settle, for a step that does not wait, so the steps after it run in the same tick. */
function settleNow(step: () => void): void {
  try {
    step();
  } catch {
    // Same reason as settle: the next step must still run.
  }
}

/**
 * Waits for a teardown step, but no longer than `ms`. A step that never settles is left
 * running; the session stops waiting for it. Never rejects, because `step` comes from
 * settle and close, which never reject.
 */
function within(step: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([step, deadline]).finally(() => clearTimeout(timer));
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Runs a step that may throw or reject, and says how it went instead of throwing. */
function outcome<T>(step: () => Promise<T>): Promise<Outcome<T>> {
  return (async () => step())().then(
    (value): Outcome<T> => ({ ok: true, value }),
    (error: unknown): Outcome<T> => ({ ok: false, error }),
  );
}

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
 * started (microphone refused, token refused, SDK or socket failure, or the mint plus the
 * handshake took longer than STARTUP_TIMEOUT_MS). In every case the reason has already
 * gone to `dispatch`, and whatever startup had opened has been released.
 */
export async function startSpeech(options: StartSpeech): Promise<SpeechSession | null> {
  const { dispatch, mint, keyterms, signal } = options;
  const trace = options.trace ?? startVoiceTrace();
  const openMic = options.openMic ?? openBrowserMic;
  const loadSdk = options.loadSdk ?? loadAssemblyAi;
  dispatch({ type: "connecting" });

  let chunker: PcmChunker | undefined;
  /**
   * What startup has made so far. The teardown below reads these before startup assigns
   * them, so they live in one holder from the first line.
   */
  const link: {
    mic?: MicCapture;
    /** Set once it is created. Closing it sends Terminate if its socket is open. */
    transcriber?: Transcriber;
    startupTimer?: ReturnType<typeof setTimeout>;
    capTimer?: ReturnType<typeof setTimeout>;
  } = {};
  /** True once the socket is open and early audio has gone out. Audio before then waits in `early`. */
  let live = false;
  /** True once the session is over for any reason. No audio is kept or sent after that. */
  let ended = false;
  /**
   * True once the session has ended any way but stop(): a cancel, the startup deadline,
   * or a failure. Its socket may still emit (a handshake the SDK retried, a late close),
   * and by then the caller may have started the next session on the same reducer, so
   * nothing from this socket is dispatched after that. stop() is the exception: it sends
   * Terminate and waits, and the final turn and Termination must still arrive.
   */
  let silenced = false;
  /** True once the socket reported its end (Termination or close) to the reducer. */
  let sawEnd = false;
  /** Why startup ended before it finished, reported once the teardown has run. */
  let endedBy: SpeechEvent | undefined;
  let markEnded = () => {};
  /** Resolves when the session ends, so startup stops waiting on a step that never settles. */
  const endedNow = new Promise<void>((resolve) => {
    markEnded = resolve;
  });
  /**
   * Aborts when the session ends. The microphone listens to it, so a cancel that lands
   * while the microphone is still being set up stops its tracks at once.
   */
  const over = new AbortController();
  const early: ArrayBuffer[] = [];
  const earlyLimit = Math.ceil(BUFFER_LIMIT_MS / 100);

  const onBlock = (block: Float32Array) => {
    if (ended || !chunker) return;
    for (const chunk of chunker.push(block)) {
      if (live && link.transcriber) {
        try {
          link.transcriber.sendAudio(chunk);
        } catch {
          // The socket is closing before its close event arrives. Stop capturing now.
          void shutDown();
          dispatch({ type: "error", message: "The voice connection dropped." });
          return;
        }
      } else {
        early.push(chunk);
        if (early.length > earlyLimit) early.shift();
      }
    }
  };

  let micReleased: Promise<void> | undefined;
  /** Closes the microphone, once, if it has opened. Waits at most TEARDOWN_STEP_TIMEOUT_MS. */
  const releaseMic = (): Promise<void> => {
    const held = link.mic;
    if (held) {
      micReleased ??= within(
        settle(() => held.close()),
        TEARDOWN_STEP_TIMEOUT_MS,
      );
    }
    return micReleased ?? Promise.resolve();
  };
  let socketReleased: Promise<void> | undefined;
  /**
   * Closes the socket, once: Terminate if it is open, then a bounded wait for Termination.
   * Our own wait is longer than the SDK's by TEARDOWN_STEP_TIMEOUT_MS, so it never cuts the
   * Termination wait short, yet still ends if the SDK's close never settles.
   */
  const releaseSocket = (): Promise<void> => {
    const held = link.transcriber;
    if (held) {
      socketReleased ??= within(
        settle(() => held.close(true, TERMINATION_TIMEOUT_MS)),
        TERMINATION_TIMEOUT_MS + TEARDOWN_STEP_TIMEOUT_MS,
      );
    }
    return socketReleased ?? Promise.resolve();
  };
  /**
   * Marks the session over and stops its timers. The teardown calls it first. Any ending
   * but stop() also silences the socket (see `silenced`).
   */
  const end = (byStop = false) => {
    ended = true;
    if (!byStop) silenced = true;
    clearTimeout(link.startupTimer);
    clearTimeout(link.capTimer);
    signal?.removeEventListener("abort", onAbort);
    over.abort();
    markEnded();
  };

  /**
   * The one teardown. Ends the session and releases what it holds: the microphone, the
   * unsent tail, then the socket with Terminate. It is safe from any point and safe to run
   * again: each resource is released once, and a failing step never skips the ones after it.
   */
  const shutDown = async (byStop = false): Promise<void> => {
    end(byStop);
    const micClosed = releaseMic();
    if (live) {
      try {
        const tail = chunker?.flush();
        if (tail) link.transcriber?.sendAudio(tail);
      } catch {
        // The socket refused the tail. Terminate below still goes out.
      }
    }
    try {
      await Promise.all([micClosed, releaseSocket()]);
    } finally {
      if (!options.trace) trace.finish();
      // stop() let the final turn and Termination through while it waited. Once that bounded
      // wait is over, nothing more from this socket may reach the reducer, which may already
      // belong to the next session. If the server never confirmed the end, say so here, or
      // the status would stay "live".
      if (byStop && !silenced) {
        silenced = true;
        if (!sawEnd) dispatch({ type: "stopped" });
      }
    }
  };
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => (stopping ??= shutDown(true));
  /** Ends a startup that failed: releases whatever is open, then reports why. */
  const fail = async (event: SpeechEvent): Promise<null> => {
    if (event.type === "mint_refused") logger.warn(ALLOWED.log.message, { code: event.reason });
    await shutDown();
    dispatch(event);
    return null;
  };

  /** Ends a startup that is still waiting. Startup then tears down and reports `reason`. */
  const abandon = (reason: SpeechEvent) => {
    if (ended || live) return;
    endedBy = reason;
    end();
  };
  /** Waits for one startup step, or resolves null if the session ends first. */
  const orEnd = <T>(step: Promise<Outcome<T>>): Promise<Outcome<T> | null> =>
    Promise.race([step, endedNow.then(() => null)]);
  /** Tears down a startup that ended early, then reports why. */
  const giveUp = async (): Promise<null> => {
    if (endedBy) return fail(endedBy);
    await shutDown();
    return null;
  };
  /** The caller's abort: cancels startup, or stops a live session. */
  function onAbort() {
    if (live) void stop();
    else abandon({ type: "cancelled" });
  }
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  if (ended) return giveUp();

  const loading = await orEnd(outcome(loadSdk));
  if (loading === null || ended) return giveUp();
  if (!loading.ok) return fail({ type: "error", message: "Voice could not load." });
  const sdk = loading.value;

  // Blocks that arrive before the chunker exists (a few milliseconds) are dropped.
  const opening = outcome(() => openMic(onBlock, over.signal));
  // Hold the capture even if startup has already ended, so it is closed, not leaked.
  void opening.then((result) => {
    if (!result.ok) return;
    link.mic = result.value;
    if (ended) void releaseMic();
  });
  const opened = await orEnd(opening);
  if (opened === null || ended) return giveUp();
  if (!opened.ok) {
    return fail(
      isMicRefusal(opened.error)
        ? { type: "mic_blocked" }
        : { type: "error", message: "The microphone did not start." },
    );
  }
  const capture = opened.value;
  try {
    chunker = new PcmChunker(sdk.createResampler(capture.sampleRate, TARGET_RATE), sdk.toPcm16);
  } catch {
    return fail({ type: "error", message: "The microphone did not start." });
  }

  // From here the mint plus the handshake must finish within STARTUP_TIMEOUT_MS.
  link.startupTimer = setTimeout(
    () => abandon({ type: "error", message: "Voice took too long to start." }),
    STARTUP_TIMEOUT_MS,
  );

  // A token that arrives after startup gave up is left unused: nothing connects with it.
  const minting = await orEnd(outcome(mint));
  if (minting === null || ended) return giveUp();
  if (!minting.ok) return fail({ type: "mint_refused", reason: "UPSTREAM" });
  const minted = minting.value;
  if (!minted.ok) return fail({ type: "mint_refused", reason: minted.reason });

  let session: Transcriber;
  try {
    session = sdk.createTranscriber({
      token: minted.token,
      sampleRate: TARGET_RATE,
      encoding: "pcm_s16le",
      speechModel: minted.model as StreamingTranscriberParams["speechModel"],
      keytermsPrompt: keyterms,
    });
  } catch {
    return fail({ type: "error", message: "Voice could not connect." });
  }
  link.transcriber = session;
  session.on("open", (begin) => {
    // A handshake that finishes after startup gave up is not a session.
    if (!ended) dispatch({ type: "begin", begin: begin as BeginMessage });
  });
  // Every handler below checks `silenced`: a session that ended without stop(), or whose
  // stop() has finished waiting, reports nothing more, so it cannot overwrite the next
  // session's state.
  session.on("turn", (turn) => {
    if (silenced) return;
    if (turn.transcript?.trim()) trace.turn(turn.end_of_turn);
    dispatch({ type: "turn", turn });
  });
  session.on("termination", (termination) => {
    if (silenced) return;
    sawEnd = true;
    dispatch({ type: "termination", termination });
  });
  // A socket that errors or closes without our stop() is gone: report it, then release
  // the microphone now instead of capturing until the session cap. That teardown
  // silences the socket. The close that follows our own stop() still reports.
  session.on("error", (error) => {
    if (silenced) return;
    dispatch({ type: "error", message: error.message });
    if (!ended) void shutDown();
  });
  session.on("close", (code, reason) => {
    if (silenced) return;
    sawEnd = true;
    dispatch({ type: "close", code, reason });
    if (!ended) void shutDown();
  });

  const connecting = outcome(() => session.connect());
  // A handshake that finishes after startup gave up (the SDK retries on its own) has
  // opened a socket that nothing will use: close it again.
  void connecting.then((result) => {
    if (result.ok && ended) void settle(() => session.close(true, TERMINATION_TIMEOUT_MS));
  });
  const connected = await orEnd(connecting);
  if (connected === null || ended) return giveUp();
  if (!connected.ok) return fail({ type: "error", message: "Voice could not connect." });
  clearTimeout(link.startupTimer);
  if (isModelMismatch(connected.value as BeginMessage, minted.model)) {
    // Another model answered. The begin event has already put the error on screen;
    // stop before any audio goes to a model nobody asked for.
    await shutDown();
    return null;
  }
  try {
    for (const chunk of early.splice(0)) session.sendAudio(chunk);
  } catch {
    // The socket went away between Begin and the first send.
    return fail({ type: "error", message: "Voice could not connect." });
  }
  trace.live(minted.model);
  live = true;

  // The server ends the session at the minted cap; stopping first sends a clean Terminate.
  link.capTimer = setTimeout(() => void stop(), Math.max(1, minted.maxSessionSeconds - 2) * 1000);
  return { stop };
}

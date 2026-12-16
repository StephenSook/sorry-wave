import { LinearResampler, float32ToPcm16 } from "assemblyai/streaming";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MintResult } from "../../convex/speech";
import {
  CHUNK_SAMPLES,
  MIN_CHUNK_SAMPLES,
  PcmChunker,
  STARTUP_TIMEOUT_MS,
  TEARDOWN_STEP_TIMEOUT_MS,
  TERMINATION_TIMEOUT_MS,
  openBrowserMic,
  startSpeech,
  type MicCapture,
  type SpeechSdk,
  type Transcriber,
} from "./stream";
import { initialSpeech, speechReducer, transcriptWords, type SpeechEvent } from "./turns";

const MIC_RATE = 48_000;
/** 20 ms of microphone audio, as the worklet posts it. */
const BLOCK = MIC_RATE / 50;

function tone(n: number): Float32Array {
  return Float32Array.from({ length: n }, (_, i) => Math.sin(i / 10) * 0.5);
}

/** Lets every pending promise step run. */
const settleAll = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A promise the test settles by hand, to hold a step open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PcmChunker", () => {
  it("cuts 48 kHz blocks into 100 ms PCM16 messages at 16 kHz", () => {
    const chunker = new PcmChunker(new LinearResampler(MIC_RATE, 16_000), float32ToPcm16);
    const out: ArrayBuffer[] = [];
    for (let i = 0; i < 4; i++) out.push(...chunker.push(tone(BLOCK)));
    expect(out).toHaveLength(0);
    out.push(...chunker.push(tone(BLOCK)));
    out.push(...chunker.push(tone(BLOCK)));
    expect(out).toHaveLength(1);
    expect(out[0].byteLength).toBe(CHUNK_SAMPLES * 2);
  });

  it("pads the tail to 50 ms and then has nothing left", () => {
    const chunker = new PcmChunker(new LinearResampler(MIC_RATE, 16_000), float32ToPcm16);
    chunker.push(tone(BLOCK));
    const tail = chunker.flush();
    expect(tail?.byteLength).toBe(MIN_CHUNK_SAMPLES * 2);
    expect(chunker.flush()).toBeNull();
  });
});

interface Fakes {
  events: SpeechEvent[];
  mic: { closed: number; feed: (block: Float32Array) => void };
  transcriber: Transcriber & {
    params?: unknown;
    sent: ArrayBuffer[];
    closes: unknown[][];
    fire: (event: string, ...args: unknown[]) => void;
  };
  sdk: SpeechSdk;
  mint: ReturnType<typeof vi.fn<() => Promise<MintResult>>>;
}

const OK_MINT: MintResult = {
  ok: true,
  token: "temporary-token",
  expiresInSeconds: 60,
  maxSessionSeconds: 180,
  model: "assemblyai-stt-3-7-realtime",
};

function fakes(
  options: { connect?: () => Promise<void>; configuration?: { model: string } } = {},
): Fakes {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const transcriber: Fakes["transcriber"] = {
    sent: [],
    closes: [],
    on: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, listener);
    },
    fire: (event, ...args) => listeners.get(event)?.(...args),
    connect: async () => {
      await (options.connect?.() ?? Promise.resolve());
      const begin = {
        type: "Begin" as const,
        id: "session-1",
        expires_at: 0,
        ...(options.configuration ? { configuration: options.configuration } : {}),
      };
      listeners.get("open")?.(begin);
      return begin;
    },
    sendAudio: (audio: ArrayBuffer) => {
      transcriber.sent.push(audio);
    },
    close: async (...args: unknown[]) => {
      transcriber.closes.push(args);
    },
  } as Fakes["transcriber"];
  const mic: Fakes["mic"] = { closed: 0, feed: () => {} };
  const sdk: SpeechSdk = {
    createTranscriber: (params) => {
      transcriber.params = params;
      return transcriber;
    },
    createResampler: (from, to) => new LinearResampler(from, to),
    toPcm16: float32ToPcm16,
  };
  return {
    events: [],
    mic,
    transcriber,
    sdk,
    mint: vi.fn<() => Promise<MintResult>>().mockResolvedValue(OK_MINT),
  };
}

function openMicWith(f: Fakes, options: { close?: () => Promise<void> } = {}) {
  return async (onBlock: (block: Float32Array) => void): Promise<MicCapture> => {
    f.mic.feed = onBlock;
    return {
      sampleRate: MIC_RATE,
      close: async () => {
        f.mic.closed += 1;
        await options.close?.();
      },
    };
  };
}

describe("startSpeech", () => {
  it("never mints a token when the microphone is refused", async () => {
    const f = fakes();
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: async () => {
        throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
      },
    });
    expect(session).toBeNull();
    expect(f.mint).not.toHaveBeenCalled();
    expect(f.events.map((e) => e.type)).toEqual(["connecting", "mic_blocked"]);
  });

  it("closes the microphone and opens no socket when the token is refused", async () => {
    const f = fakes();
    f.mint.mockResolvedValue({ ok: false, reason: "BUSY", retryAfterMs: 1000 });
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.params).toBeUndefined();
    expect(f.events.at(-1)).toEqual({ type: "mint_refused", reason: "BUSY" });
  });

  it("closes the microphone and spends no token when the resampler cannot be made", async () => {
    const f = fakes();
    f.sdk.createResampler = () => {
      throw new Error("sourceRate and targetRate must be positive");
    };
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.mic.closed).toBe(1);
    expect(f.mint).not.toHaveBeenCalled();
    expect(f.events.at(-1)).toEqual({ type: "error", message: "The microphone did not start." });
  });

  it("closes the microphone when the transcriber cannot be made", async () => {
    const f = fakes();
    f.sdk.createTranscriber = () => {
      throw new Error("`sampleRate` is required");
    };
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.mic.closed).toBe(1);
    expect(f.events.at(-1)).toEqual({ type: "error", message: "Voice could not connect." });
  });

  it("releases the microphone and the socket when early audio cannot be sent", async () => {
    const f = fakes({
      connect: async () => {
        for (let i = 0; i < 25; i++) f.mic.feed(tone(BLOCK));
        f.transcriber.sendAudio = () => {
          throw new Error("Socket is not open for communication");
        };
      },
    });
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    expect(f.events.at(-1)).toEqual({ type: "error", message: "Voice could not connect." });
  });

  it("asks for the minted model, 16 kHz PCM and the corner's keyterms, and nothing else", async () => {
    const f = fakes();
    await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: ["Halsted Street", "Roosevelt Road"],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(f.transcriber.params).toEqual({
      token: "temporary-token",
      sampleRate: 16_000,
      encoding: "pcm_s16le",
      speechModel: "assemblyai-stt-3-7-realtime",
      keytermsPrompt: ["Halsted Street", "Roosevelt Road"],
    });
    expect(f.mint).toHaveBeenCalledTimes(1);
    expect(f.events.map((e) => e.type)).toEqual(["connecting", "begin"]);
  });

  it("keeps audio spoken while the socket connects and sends it first, in order", async () => {
    const f = fakes({
      connect: async () => {
        // Half a second of speech arrives before the socket opens.
        for (let i = 0; i < 25; i++) f.mic.feed(tone(BLOCK));
      },
    });
    await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(f.transcriber.sent.length).toBeGreaterThanOrEqual(4);
    const before = f.transcriber.sent.length;
    for (let i = 0; i < 5; i++) f.mic.feed(tone(BLOCK));
    expect(f.transcriber.sent.length).toBe(before + 1);
  });

  it("stops once: closes the mic, sends the tail, then Terminate with a bounded wait", async () => {
    const f = fakes();
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    f.mic.feed(tone(BLOCK));
    await Promise.all([session?.stop(), session?.stop()]);
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.sent.at(-1)?.byteLength).toBe(MIN_CHUNK_SAMPLES * 2);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    // Audio after stop goes nowhere.
    const sent = f.transcriber.sent.length;
    for (let i = 0; i < 10; i++) f.mic.feed(tone(BLOCK));
    expect(f.transcriber.sent.length).toBe(sent);
  });

  it("still sends Terminate when closing the microphone fails, and stop stays safe to repeat", async () => {
    const f = fakes();
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f, {
        close: async () => {
          throw new Error("AudioContext.close failed");
        },
      }),
    });
    await expect(session?.stop()).resolves.toBeUndefined();
    await expect(session?.stop()).resolves.toBeUndefined();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
  });

  it("still sends Terminate when sending the tail fails", async () => {
    const f = fakes();
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    // 20 ms of audio is held as the tail; the socket then refuses it.
    f.mic.feed(tone(BLOCK));
    f.transcriber.sendAudio = () => {
      throw new Error("Socket is not open for communication");
    };
    await expect(session?.stop()).resolves.toBeUndefined();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
  });

  it("stops by itself two seconds before the minted session cap", async () => {
    vi.useFakeTimers();
    const f = fakes();
    await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    await vi.advanceTimersByTimeAsync((OK_MINT.ok ? OK_MINT.maxSessionSeconds - 2 : 0) * 1000 - 1);
    expect(f.transcriber.closes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.transcriber.closes).toHaveLength(1);
    expect(f.mic.closed).toBe(1);
  });

  it("closes the microphone and says so when the socket cannot connect", async () => {
    const f = fakes({
      connect: async () => {
        throw new Error("handshake failed");
      },
    });
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.mic.closed).toBe(1);
    expect(f.events.at(-1)).toEqual({ type: "error", message: "Voice could not connect." });
  });

  it("forwards turns, termination and close to the reducer", async () => {
    const f = fakes();
    await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    f.transcriber.fire("turn", { type: "Turn", turn_order: 0, words: [] });
    f.transcriber.fire("termination", { type: "Termination", session_duration_seconds: 4 });
    f.transcriber.fire("close", 1000, "");
    expect(f.events.map((e) => e.type)).toEqual([
      "connecting",
      "begin",
      "turn",
      "termination",
      "close",
    ]);
  });
});

describe("startSpeech startup deadline", () => {
  const TOO_SLOW = { type: "error", message: "Voice took too long to start." };

  function start(f: Fakes) {
    return startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
  }

  it("closes the mic and says so when the token never arrives", async () => {
    vi.useFakeTimers();
    const f = fakes();
    f.mint.mockReturnValue(new Promise(() => {}));
    const started = start(f);
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1);
    expect(f.mint).toHaveBeenCalledTimes(1);
    expect(f.mic.closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.params).toBeUndefined();
    expect(f.events.at(-1)).toEqual(TOO_SLOW);
    await expect(started).resolves.toBeNull();
  });

  it("closes the mic and the socket and says so when the handshake never finishes", async () => {
    vi.useFakeTimers();
    const f = fakes({ connect: () => new Promise(() => {}) });
    const started = start(f);
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    expect(f.events.at(-1)).toEqual(TOO_SLOW);
    await expect(started).resolves.toBeNull();
  });

  it("connects nothing with a token that arrives after the deadline", async () => {
    vi.useFakeTimers();
    const f = fakes();
    const token = deferred<MintResult>();
    f.mint.mockReturnValue(token.promise);
    const started = start(f);
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    token.resolve(OK_MINT);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.transcriber.params).toBeUndefined();
    expect(f.events.at(-1)).toEqual(TOO_SLOW);
    await expect(started).resolves.toBeNull();
  });

  it("closes a socket whose handshake finishes after the deadline, and reports no Begin", async () => {
    vi.useFakeTimers();
    const gate = deferred<void>();
    const f = fakes({ connect: () => gate.promise });
    const started = start(f);
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    expect(f.transcriber.closes).toHaveLength(1);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.transcriber.closes).toHaveLength(2);
    expect(f.events.map((e) => e.type)).not.toContain("begin");
    await expect(started).resolves.toBeNull();
  });

  it("leaves a session that started in time running past the deadline", async () => {
    vi.useFakeTimers();
    const f = fakes();
    const session = await start(f);
    expect(session).not.toBeNull();
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS + 1_000);
    const before = f.transcriber.sent.length;
    for (let i = 0; i < 5; i++) f.mic.feed(tone(BLOCK));
    expect(f.transcriber.sent.length).toBe(before + 1);
    expect(f.mic.closed).toBe(0);
    expect(f.events.map((e) => e.type)).not.toContain("error");
  });
});

describe("startSpeech when a close never settles", () => {
  const never = () => new Promise<void>(() => {});

  function start(f: Fakes, closeMic?: () => Promise<void>) {
    return startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f, { close: closeMic }),
    });
  }

  /** Records when a promise settles, so a test can see one that is still waiting. */
  function watch<T>(promise: Promise<T>) {
    const seen: { settled: boolean; value?: T } = { settled: false };
    void promise.then((value) => {
      seen.settled = true;
      seen.value = value;
    });
    return seen;
  }

  it("still reports the startup deadline and resolves null", async () => {
    vi.useFakeTimers();
    const f = fakes();
    f.mint.mockReturnValue(new Promise(() => {}));
    const started = watch(start(f, never));
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    expect(f.mic.closed).toBe(1);
    await vi.advanceTimersByTimeAsync(TEARDOWN_STEP_TIMEOUT_MS);
    expect(f.events.at(-1)).toEqual({ type: "error", message: "Voice took too long to start." });
    expect(started).toEqual({ settled: true, value: null });
  });

  it("lets stop() resolve within the bound when closing the mic never settles", async () => {
    vi.useFakeTimers();
    const f = fakes();
    const session = await start(f, never);
    const stopped = watch(session?.stop() ?? Promise.resolve());
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    await vi.advanceTimersByTimeAsync(TEARDOWN_STEP_TIMEOUT_MS);
    expect(stopped.settled).toBe(true);
  });

  it("lets stop() wait out Termination, then resolve within the bound, when the socket close never settles", async () => {
    vi.useFakeTimers();
    const f = fakes();
    f.transcriber.close = (...args: unknown[]) => {
      f.transcriber.closes.push(args);
      return never();
    };
    const session = await start(f);
    const stopped = watch(session?.stop() ?? Promise.resolve());
    expect(f.mic.closed).toBe(1);
    await vi.advanceTimersByTimeAsync(TERMINATION_TIMEOUT_MS);
    expect(stopped.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(TEARDOWN_STEP_TIMEOUT_MS);
    expect(stopped.settled).toBe(true);
  });
});

describe("startSpeech cancel", () => {
  function start(f: Fakes, signal: AbortSignal, openMic = openMicWith(f)) {
    return startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic,
      signal,
    });
  }

  it("releases the mic and uses no token when the caller stops while minting", async () => {
    const f = fakes();
    const token = deferred<MintResult>();
    f.mint.mockReturnValue(token.promise);
    const controller = new AbortController();
    const started = start(f, controller.signal);
    await settleAll();
    expect(f.mint).toHaveBeenCalledTimes(1);
    controller.abort();
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.events.at(-1)).toEqual({ type: "cancelled" });
    await expect(started).resolves.toBeNull();
    token.resolve(OK_MINT);
    await settleAll();
    expect(f.transcriber.params).toBeUndefined();
  });

  it("closes a microphone that opens after the caller stopped, and never mints", async () => {
    const f = fakes();
    const permission = deferred<void>();
    const open = openMicWith(f);
    const controller = new AbortController();
    const started = start(f, controller.signal, async (onBlock) => {
      await permission.promise;
      return open(onBlock);
    });
    await settleAll();
    controller.abort();
    permission.resolve();
    await settleAll();
    expect(f.mint).not.toHaveBeenCalled();
    expect(f.mic.closed).toBe(1);
    expect(f.events.at(-1)).toEqual({ type: "cancelled" });
    await expect(started).resolves.toBeNull();
  });

  it("stops a live session like stop() does when the caller aborts", async () => {
    const f = fakes();
    const controller = new AbortController();
    const session = await start(f, controller.signal);
    expect(session).not.toBeNull();
    controller.abort();
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    expect(f.events.map((e) => e.type)).not.toContain("cancelled");
  });

  it("opens nothing when the signal is already aborted", async () => {
    const f = fakes();
    const openMic = vi.fn(openMicWith(f));
    const session = await start(f, AbortSignal.abort(), openMic);
    expect(session).toBeNull();
    expect(openMic).not.toHaveBeenCalled();
    expect(f.mint).not.toHaveBeenCalled();
    expect(f.events.map((e) => e.type)).toEqual(["connecting", "cancelled"]);
  });
});

describe("startSpeech after the socket drops", () => {
  async function live(f: Fakes) {
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).not.toBeNull();
    return session;
  }

  it("releases the mic when the socket closes without a stop", async () => {
    const f = fakes();
    await live(f);
    f.transcriber.fire("close", 1006, "");
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toHaveLength(1);
    expect(f.events.at(-1)).toEqual({ type: "close", code: 1006, reason: "" });
    const sent = f.transcriber.sent.length;
    for (let i = 0; i < 10; i++) f.mic.feed(tone(BLOCK));
    expect(f.transcriber.sent.length).toBe(sent);
  });

  it("releases the mic when the socket reports an error", async () => {
    const f = fakes();
    await live(f);
    f.transcriber.fire("error", new Error("network down"));
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toHaveLength(1);
    expect(f.events.filter((e) => e.type === "error")).toEqual([
      { type: "error", message: "network down" },
    ]);
  });

  it("dispatches no error and releases nothing twice on the normal close after stop", async () => {
    const f = fakes();
    const session = await live(f);
    await session?.stop();
    f.transcriber.fire("close", 1000, "Session ended");
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toHaveLength(1);
    expect(f.events.map((e) => e.type)).not.toContain("error");
  });

  it("releases the mic and says so when a send fails mid-session", async () => {
    const f = fakes();
    await live(f);
    f.transcriber.sendAudio = () => {
      throw new Error("Socket is not open for communication");
    };
    // 100 ms of audio completes one message, which the closing socket refuses.
    for (let i = 0; i < 5; i++) f.mic.feed(tone(BLOCK));
    await settleAll();
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toHaveLength(1);
    expect(f.events.at(-1)).toEqual({ type: "error", message: "The voice connection dropped." });
  });
});

describe("startSpeech when Begin reports another model", () => {
  it("sends no audio, stops the session with Terminate, and the reducer keeps the error", async () => {
    const f = fakes({
      configuration: { model: "universal-streaming-english" },
      connect: async () => {
        for (let i = 0; i < 25; i++) f.mic.feed(tone(BLOCK));
      },
    });
    const session = await startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
    });
    expect(session).toBeNull();
    expect(f.transcriber.sent).toHaveLength(0);
    expect(f.mic.closed).toBe(1);
    expect(f.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    // What the server sends after Terminate must not hide the error.
    f.transcriber.fire("termination", { type: "Termination", session_duration_seconds: 1 });
    f.transcriber.fire("close", 1000, "Session ended");
    const state = f.events.reduce(speechReducer, initialSpeech(OK_MINT.ok ? OK_MINT.model : ""));
    expect(state.status).toBe("error");
    expect(state.modelCheck).toBe("mismatch");
  });
});

describe("startSpeech when two sessions share one reducer", () => {
  /** One reducer that every session dispatches to, as the talk control holds it. */
  function sharedReducer() {
    let state = initialSpeech(OK_MINT.ok ? OK_MINT.model : "");
    return {
      dispatch: (event: SpeechEvent) => {
        state = speechReducer(state, event);
      },
      state: () => state,
    };
  }

  function start(f: Fakes, dispatch: (event: SpeechEvent) => void, signal?: AbortSignal) {
    return startSpeech({
      dispatch,
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      openMic: openMicWith(f),
      signal,
    });
  }

  function finalTurn(text: string) {
    return {
      type: "Turn",
      turn_order: 0,
      turn_is_formatted: true,
      end_of_turn: true,
      end_of_turn_confidence: 0.9,
      transcript: text,
      words: [{ text, start: 0, end: 250, confidence: 0.9, word_is_final: true }],
    };
  }

  /** Session A ends one way, then hands back its fakes so the test can fire on its socket. */
  const endings: Record<string, (dispatch: (event: SpeechEvent) => void) => Promise<Fakes>> = {
    "a cancel during the handshake": async (dispatch) => {
      const a = fakes({ connect: () => new Promise(() => {}) });
      const controller = new AbortController();
      const started = start(a, dispatch, controller.signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(a.transcriber.params).toBeDefined();
      controller.abort();
      await expect(started).resolves.toBeNull();
      return a;
    },
    "the startup deadline during the handshake": async (dispatch) => {
      const a = fakes({ connect: () => new Promise(() => {}) });
      const started = start(a, dispatch);
      await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
      await expect(started).resolves.toBeNull();
      return a;
    },
    "a handshake that failed": async (dispatch) => {
      const a = fakes({
        connect: async () => {
          throw new Error("handshake failed");
        },
      });
      await expect(start(a, dispatch)).resolves.toBeNull();
      return a;
    },
    "a normal stop()": async (dispatch) => {
      const a = fakes();
      const session = await start(a, dispatch);
      expect(session).not.toBeNull();
      await session?.stop();
      return a;
    },
    "a stop() whose socket never answered": async (dispatch) => {
      const a = fakes();
      a.transcriber.close = async (...args: unknown[]) => {
        a.transcriber.closes.push(args);
        await new Promise(() => {});
      };
      const session = await start(a, dispatch);
      const stopped = session?.stop();
      await vi.advanceTimersByTimeAsync(TERMINATION_TIMEOUT_MS + TEARDOWN_STEP_TIMEOUT_MS);
      await stopped;
      return a;
    },
    "a socket that dropped while live": async (dispatch) => {
      const a = fakes();
      await expect(start(a, dispatch)).resolves.not.toBeNull();
      a.transcriber.fire("close", 1006, "");
      await vi.advanceTimersByTimeAsync(0);
      return a;
    },
  };

  it.each(Object.keys(endings))(
    "ignores the old socket after %s, once the next session is live",
    async (ending) => {
      vi.useFakeTimers();
      const shared = sharedReducer();
      const a = await endings[ending](shared.dispatch);
      const b = fakes();
      await expect(start(b, shared.dispatch)).resolves.not.toBeNull();
      expect(shared.state().status).toBe("live");
      // Everything the old socket might still say after its session ended.
      a.transcriber.fire("turn", finalTurn("stale"));
      a.transcriber.fire("termination", { type: "Termination", session_duration_seconds: 2 });
      a.transcriber.fire("error", new Error("late error from the old socket"));
      a.transcriber.fire("close", 1006, "");
      expect(shared.state()).toMatchObject({ status: "live", turns: [] });
      expect(shared.state().error).toBeUndefined();
      expect(shared.state().sessionSeconds).toBeUndefined();
    },
  );

  it("ends the status when stop() gives up waiting on a socket that never answers", async () => {
    vi.useFakeTimers();
    const shared = sharedReducer();
    const a = fakes();
    a.transcriber.close = async (...args: unknown[]) => {
      a.transcriber.closes.push(args);
      await new Promise(() => {});
    };
    const session = await start(a, shared.dispatch);
    expect(shared.state().status).toBe("live");
    let done = false;
    void session?.stop().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(TERMINATION_TIMEOUT_MS + TEARDOWN_STEP_TIMEOUT_MS);
    expect(done).toBe(true);
    expect(shared.state().status).toBe("ended");
  });

  it("still delivers the final turn and Termination that arrive while stop() waits", async () => {
    const shared = sharedReducer();
    const a = fakes();
    const termination = deferred<void>();
    a.transcriber.close = async (...args: unknown[]) => {
      a.transcriber.closes.push(args);
      await termination.promise;
    };
    const session = await start(a, shared.dispatch);
    const stopped = session?.stop();
    expect(a.transcriber.closes).toEqual([[true, TERMINATION_TIMEOUT_MS]]);
    a.transcriber.fire("turn", finalTurn("hello"));
    a.transcriber.fire("termination", { type: "Termination", session_duration_seconds: 2 });
    termination.resolve();
    await stopped;
    expect(transcriptWords(shared.state()).map((w) => w.text)).toEqual(["hello"]);
    expect(shared.state()).toMatchObject({ status: "ended", sessionSeconds: 2 });
  });
});

describe("openBrowserMic", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "mediaDevices");
  });

  /** Stands in for the browser's microphone and Web Audio objects. */
  function browserAudio(
    options: {
      construct?: () => void;
      addModule?: () => Promise<void>;
      closeContext?: () => Promise<void>;
      disconnectNode?: () => void;
      /** Holds the permission prompt open until it settles. */
      permission?: () => Promise<void>;
      trackCount?: number;
    } = {},
  ) {
    const tracks = Array.from({ length: options.trackCount ?? 1 }, () => ({ stop: vi.fn() }));
    const track = tracks[0];
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const contexts: FakeContext[] = [];
    const nodes: FakeNode[] = [];
    class FakeContext {
      sampleRate = MIC_RATE;
      state = "running";
      audioWorklet = { addModule: vi.fn(options.addModule ?? (async () => {})) };
      close = vi.fn(
        options.closeContext ??
          (async () => {
            this.state = "closed";
          }),
      );
      createMediaStreamSource = () => source;
      constructor() {
        options.construct?.();
        contexts.push(this);
      }
    }
    class FakeNode {
      port: { onmessage: unknown } = { onmessage: null };
      disconnect = vi.fn(options.disconnectNode ?? (() => {}));
      constructor() {
        nodes.push(this);
      }
    }
    vi.stubGlobal("AudioContext", FakeContext);
    vi.stubGlobal("AudioWorkletNode", FakeNode);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          await options.permission?.();
          return { getTracks: () => tracks };
        },
      },
    });
    return { track, tracks, contexts, nodes };
  }

  it("stops every track before any other close step, even when closing the context hangs", async () => {
    const audio = browserAudio({ trackCount: 2, closeContext: () => new Promise(() => {}) });
    const capture = await openBrowserMic(() => {});
    void capture.close();
    for (const track of audio.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("still rejects with the worklet failure when closing the context never settles", async () => {
    vi.useFakeTimers();
    const audio = browserAudio({
      addModule: () => Promise.reject(new Error("worklet failed")),
      closeContext: () => new Promise(() => {}),
    });
    let result = "pending";
    void openBrowserMic(() => {}).then(
      () => (result = "opened"),
      (error: Error) => (result = error.message),
    );
    await vi.advanceTimersByTimeAsync(TEARDOWN_STEP_TIMEOUT_MS);
    expect(result).toBe("worklet failed");
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("stops the tracks at once when aborted while the worklet is still loading", async () => {
    const audio = browserAudio({ addModule: () => new Promise(() => {}) });
    const controller = new AbortController();
    const opening = openBrowserMic(() => {}, controller.signal);
    await settleAll();
    expect(audio.contexts[0]?.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    expect(audio.track.stop).not.toHaveBeenCalled();
    controller.abort();
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(audio.contexts[0]?.close).toHaveBeenCalledTimes(1);
  });

  it("stops the tracks and builds nothing when aborted while permission is pending", async () => {
    const permission = deferred<void>();
    const audio = browserAudio({ permission: () => permission.promise });
    const controller = new AbortController();
    const opening = openBrowserMic(() => {}, controller.signal);
    controller.abort();
    permission.resolve();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts).toHaveLength(0);
  });

  it("rejects at once when aborted while permission never answers, and stops tracks granted later", async () => {
    const permission = deferred<void>();
    const audio = browserAudio({ permission: () => permission.promise });
    const controller = new AbortController();
    let result = "pending";
    void openBrowserMic(() => {}, controller.signal).then(
      () => (result = "opened"),
      (error: Error) => (result = error.name),
    );
    controller.abort();
    await settleAll();
    expect(result).toBe("AbortError");
    permission.resolve();
    await settleAll();
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts).toHaveLength(0);
  });

  it("rejects at once when aborted while the worklet never loads", async () => {
    const audio = browserAudio({ addModule: () => new Promise(() => {}) });
    const controller = new AbortController();
    let result = "pending";
    void openBrowserMic(() => {}, controller.signal).then(
      () => (result = "opened"),
      (error: Error) => (result = error.name),
    );
    await settleAll();
    controller.abort();
    await settleAll();
    expect(result).toBe("AbortError");
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("lets close() resolve within the bound when closing the context never settles", async () => {
    vi.useFakeTimers();
    const audio = browserAudio({ closeContext: () => new Promise(() => {}) });
    const capture = await openBrowserMic(() => {});
    let done = false;
    void capture.close().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(TEARDOWN_STEP_TIMEOUT_MS);
    expect(done).toBe(true);
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("builds no worklet node when aborted while the worklet loads and it then loads", async () => {
    const loaded = deferred<void>();
    const audio = browserAudio({ addModule: () => loaded.promise });
    const controller = new AbortController();
    const opening = openBrowserMic(() => {}, controller.signal);
    await settleAll();
    controller.abort();
    loaded.resolve();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(audio.nodes).toHaveLength(0);
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("closes once when the signal aborts after setup, and close() is still safe", async () => {
    const audio = browserAudio();
    const controller = new AbortController();
    const capture = await openBrowserMic(() => {}, controller.signal);
    controller.abort();
    await capture.close();
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts[0]?.close).toHaveBeenCalledTimes(1);
  });

  it("stops the tracks when startSpeech is cancelled while the worklet is still loading", async () => {
    const audio = browserAudio({ addModule: () => new Promise(() => {}) });
    const f = fakes();
    const controller = new AbortController();
    const started = startSpeech({
      dispatch: (e) => f.events.push(e),
      mint: f.mint,
      keyterms: [],
      loadSdk: async () => f.sdk,
      signal: controller.signal,
    });
    await settleAll();
    expect(audio.contexts[0]?.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    await expect(started).resolves.toBeNull();
    expect(f.events.at(-1)).toEqual({ type: "cancelled" });
    expect(f.mint).not.toHaveBeenCalled();
  });

  it("stops the tracks when the AudioContext cannot be made", async () => {
    const audio = browserAudio({
      construct: () => {
        throw new Error("no audio output");
      },
    });
    await expect(openBrowserMic(() => {})).rejects.toThrow("no audio output");
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("stops the tracks and closes the context when the worklet cannot load", async () => {
    const audio = browserAudio({ addModule: () => Promise.reject(new Error("worklet failed")) });
    await expect(openBrowserMic(() => {})).rejects.toThrow("worklet failed");
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts[0]?.close).toHaveBeenCalledTimes(1);
  });

  it("reports the worklet failure, not the close failure, when both fail", async () => {
    const audio = browserAudio({
      addModule: () => Promise.reject(new Error("worklet failed")),
      closeContext: () => Promise.reject(new Error("close failed")),
    });
    await expect(openBrowserMic(() => {})).rejects.toThrow("worklet failed");
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
  });

  it("still stops the tracks and closes the context when a disconnect throws", async () => {
    const audio = browserAudio({
      disconnectNode: () => {
        throw new Error("already disconnected");
      },
    });
    const capture = await openBrowserMic(() => {});
    await expect(capture.close()).resolves.toBeUndefined();
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts[0]?.close).toHaveBeenCalledTimes(1);
  });

  it("releases everything once when closed twice", async () => {
    const audio = browserAudio();
    const capture = await openBrowserMic(() => {});
    await Promise.all([capture.close(), capture.close()]);
    expect(audio.track.stop).toHaveBeenCalledTimes(1);
    expect(audio.contexts[0]?.close).toHaveBeenCalledTimes(1);
  });
});

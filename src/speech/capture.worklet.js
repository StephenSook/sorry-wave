// Runs on the audio thread. Copies microphone samples to the main thread in blocks of
// about 20 ms, untouched: resampling and encoding happen in src/speech/stream.ts.
/* global AudioWorkletProcessor, registerProcessor, sampleRate */

const BLOCK_SECONDS = 0.02;

class SorryWaveCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(Math.max(128, Math.round(sampleRate * BLOCK_SECONDS)));
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let read = 0;
    while (read < channel.length) {
      const n = Math.min(channel.length - read, this.block.length - this.filled);
      this.block.set(channel.subarray(read, read + n), this.filled);
      this.filled += n;
      read += n;
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block.slice(0));
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("sorry-wave-capture", SorryWaveCapture);

import { vi } from "vitest";

function parameter() {
  return { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
}

export class FakeAudio {
  static constructed = vi.fn();
  constructor() {
    FakeAudio.constructed(this);
  }

  currentTime = 3;
  destination = {};
  resume = vi.fn(async () => {});
  suspend = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createGain = vi.fn(() => ({ gain: parameter(), connect: vi.fn() }));
  createOscillator = vi.fn(() => ({
    frequency: parameter(),
    type: "sine",
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }));

  get starts() {
    return this.createOscillator.mock.results.flatMap(({ value }) =>
      value.start.mock.calls.map(() => value.frequency.setValueAtTime.mock.calls[0][0]),
    );
  }
}

import { render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pt } from "../corner/geometry";
import type { RecordPainter } from "../motion/timeline";
import { RecordLayer } from "./RecordLayer";

// TEST DATA: made-up positions, not real crashes.
const POINTS: Pt[] = [
  [1, 2],
  [-3, 4],
  [5, -6],
];

let clears = 0;
let arcs = 0;

beforeEach(() => {
  clears = 0;
  arcs = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        setTransform() {},
        clearRect() {
          clears += 1;
        },
        beginPath() {},
        arc() {
          arcs += 1;
        },
        stroke() {},
      }) as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RecordLayer", () => {
  it("clears the canvas when the records go, even part way through a motion", () => {
    const painter = createRef<RecordPainter>();
    const view = render(<RecordLayer ref={painter} points={POINTS} />);
    painter.current!.drop(50);
    const before = clears;
    view.rerender(<RecordLayer ref={painter} points={[]} />);
    expect(clears).toBe(before + 1);
  });

  it("does not redraw when it renders again with the same records", () => {
    const painter = createRef<RecordPainter>();
    const view = render(<RecordLayer ref={painter} points={POINTS} />);
    painter.current!.settle();
    expect(arcs).toBe(POINTS.length);
    const before = clears;
    view.rerender(<RecordLayer ref={painter} points={POINTS} />);
    view.rerender(<RecordLayer ref={painter} points={POINTS} />);
    expect(clears).toBe(before);
  });
});

describe("RecordLayer screen density", () => {
  const listeners: (() => void)[] = [];
  let ratio = 1;

  beforeEach(() => {
    listeners.length = 0;
    ratio = 1;
    vi.spyOn(window, "devicePixelRatio", "get").mockImplementation(() => ratio);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: (_: string, listener: () => void) => listeners.push(listener),
      removeEventListener: () => {},
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refits the canvas when the screen density changes and the box does not", () => {
    render(<RecordLayer points={POINTS} />);
    const canvas = document.querySelector("canvas")!;
    expect(canvas.width).toBe(100);
    ratio = 2;
    for (const listener of [...listeners]) listener();
    expect(canvas.width).toBe(200);
  });
});

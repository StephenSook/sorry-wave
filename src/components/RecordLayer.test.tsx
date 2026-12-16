import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  groupSpots,
  spotCountLabels,
  spotMergeM,
  type LegLabel,
  type Pt,
} from "../corner/geometry";
import { RecordLayer, type RecordLayerHandle } from "./RecordLayer";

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
    const painter = createRef<RecordLayerHandle>();
    const view = render(<RecordLayer ref={painter} points={POINTS} />);
    painter.current!.drop(50);
    const before = clears;
    view.rerender(<RecordLayer ref={painter} points={[]} />);
    expect(clears).toBe(before + 1);
  });

  it("does not redraw when it renders again with the same records", () => {
    const painter = createRef<RecordLayerHandle>();
    const view = render(<RecordLayer ref={painter} points={POINTS} />);
    painter.current!.settle();
    expect(arcs).toBe(POINTS.length);
    const before = clears;
    view.rerender(<RecordLayer ref={painter} points={POINTS} />);
    view.rerender(<RecordLayer ref={painter} points={POINTS} />);
    expect(clears).toBe(before);
  });
});

describe("RecordLayer spots", () => {
  // TEST DATA: two records at one place and one apart, not real crashes.
  const STACKED: Pt[] = [
    [1, 2],
    [1, 2],
    [-20, 4],
  ];

  it("draws one mark per spot and, once settled, the count beside a spot of 2 or more", () => {
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={STACKED} />);
    const canvas = screen.getByTestId("record-layer");
    expect(canvas).toHaveAttribute("data-records", "3");
    expect(canvas).toHaveAttribute("data-spots", "2");
    expect(canvas).toHaveAttribute(
      "aria-label",
      "3 crashes on file at 2 spots, where each record places it. The largest holds 2.",
    );
    expect(document.querySelectorAll("[data-spot-count]")).toHaveLength(0);
    act(() => painter.current!.settle());
    expect(arcs).toBe(2);
    const labels = [...document.querySelectorAll("[data-spot-count]")];
    expect(labels.map((l) => l.textContent)).toEqual(["2"]);
    expect(labels[0]).toHaveAttribute("data-spot-count", "2");
  });

  it("sizes and places each count by the label rule, so labels never overlap", () => {
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={STACKED} />);
    act(() => painter.current!.settle());
    // jsdom has no layout, so the drawing is taken at its phone width, as the layer does.
    const rule = spotCountLabels(groupSpots(STACKED, spotMergeM(0)), 0).find((l) => l !== null);
    if (!rule || rule.place === "hidden") throw new Error("the rule shows this count");
    const label = document.querySelector<HTMLElement>("[data-spot-count]")!;
    expect(label.style.width).toBe(`${rule.w}px`);
    expect(label.style.height).toBe(`${rule.h}px`);
    expect(label.style.lineHeight).toBe(label.style.height);
    expect(label.style.fontSize).toBe(`${rule.fontPx}px`);
    expect(label.style.transform).toBe(`translate(${rule.place.dx}px, ${rule.place.dy}px)`);
  });

  it("places each count clear of the street names it is given", () => {
    // TEST DATA: a street name laid over the place up and right of the pile at (1, 2) m.
    const streets: LegLabel[] = [{ legId: "syn", text: "PLANTED", x: 5.3, y: 4, angleDeg: 0 }];
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={STACKED} streets={streets} />);
    act(() => painter.current!.settle());
    const spots = groupSpots(STACKED, spotMergeM(0));
    const rule = spotCountLabels(spots, 0, streets).find((l) => l !== null);
    const blind = spotCountLabels(spots, 0).find((l) => l !== null);
    if (!rule || rule.place === "hidden" || !blind || blind.place === "hidden") {
      throw new Error("the rule shows this count");
    }
    expect(rule.place).not.toEqual(blind.place);
    const label = document.querySelector<HTMLElement>("[data-spot-count]")!;
    expect(label.style.transform).toBe(`translate(${rule.place.dx}px, ${rule.place.dy}px)`);
  });

  it("keeps a count with no room hidden in the page, so the counts still add up", () => {
    // TEST DATA: one record on each point of a grid about 8 px apart on a phone, and a pile of
    // two at its centre. No count label fits among the marks.
    const grid: Pt[] = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) grid.push([i * 2.7, j * 2.7]);
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={[...grid, [0, 0]]} />);
    act(() => painter.current!.settle());
    const labels = [...document.querySelectorAll<HTMLElement>("[data-spot-count]")];
    expect(labels.map((l) => l.dataset.spotCount)).toEqual(["2"]);
    expect(labels[0].hidden).toBe(true);
    expect(screen.getByTestId("record-layer")).toHaveAttribute(
      "aria-label",
      "82 crashes on file at 81 spots, where each record places it. The largest holds 2.",
    );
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

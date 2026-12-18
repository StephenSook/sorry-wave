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
import { ARROW_LAND_MARK, markLand, PILE_LIT_MARK } from "../motion/probe";
import { lightAt, PILE_LIGHT, pileLightMs } from "../motion/timeline";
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
        fill() {},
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
      "3 crashes on file, drawn as 2 marks; nearby crashes share a mark. The largest mark holds 2.",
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
      "82 crashes on file, drawn as 81 marks; nearby crashes share a mark. The largest mark holds 2.",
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

describe("RecordLayer pile light", () => {
  // TEST DATA: made-up positions, not real crashes. The first two moved the same way.
  const PILE: Pt[] = [
    [1, 2],
    [-20, 4],
    [25, -30],
  ];
  const SAME = [true, true, false];
  type Mark = { alpha: number; op: string; style: string; sweep: number; radius: number };
  let strokes: Mark[] = [];
  let fills: Mark[] = [];
  // A real canvas keeps one context, and its state, from frame to frame.
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

  beforeEach(() => {
    strokes = [];
    fills = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const kept = contexts.get(this);
      if (kept) return kept;
      let sweep = 0;
      let radius = 0;
      const mark = (style: string): Mark => ({
        alpha: g.globalAlpha,
        op: g.globalCompositeOperation,
        style,
        sweep: Math.round((sweep / (2 * Math.PI)) * 100) / 100,
        radius,
      });
      const g = {
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        strokeStyle: "#ffffff",
        fillStyle: "#000000",
        lineWidth: 1,
        setTransform() {},
        clearRect() {},
        beginPath() {},
        arc(_x: number, _y: number, r: number, from: number, to: number) {
          sweep = to - from;
          radius = r;
        },
        stroke() {
          strokes.push(mark(g.strokeStyle));
        },
        fill() {
          fills.push(mark(g.fillStyle));
        },
      };
      contexts.set(this, g as unknown as CanvasRenderingContext2D);
      return g as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  });

  afterEach(() => {
    performance.clearMarks(ARROW_LAND_MARK);
    performance.clearMarks(PILE_LIT_MARK);
  });

  it("fills the records that moved the same way, rings each once in the accent, and dims the rest", () => {
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={PILE} matching={SAME} />);
    act(() => painter.current!.settle());
    strokes = [];
    act(() => painter.current!.light(lightAt(pileLightMs("full"), "full")));
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2");
    // Solid against hollow, so a match does not differ by brightness alone (WCAG 1.4.1).
    const mark = fills[0]!.radius;
    expect(fills).toEqual([
      { alpha: 1, op: "source-over", style: "#ffffff", sweep: 1, radius: mark },
      { alpha: 1, op: "source-over", style: "#ffffff", sweep: 1, radius: mark },
    ]);
    const ink = strokes.filter((s) => s.style === "#ffffff");
    expect(ink.filter((s) => s.op === "source-over").map((s) => s.alpha)).toEqual([0.08, 1, 1]);
    expect(ink.filter((s) => s.op === "lighter").map((s) => s.alpha)).toEqual([0.18, 0.18]);
    // One ring per match, on the mark's own edge: it takes no room the mark does not.
    expect(strokes.filter((s) => s.style === "#ffd21f")).toEqual([
      { alpha: 1, op: "source-over", style: "#ffd21f", sweep: 1, radius: mark },
      { alpha: 1, op: "source-over", style: "#ffd21f", sweep: 1, radius: mark },
    ]);
    // Settled again, every mark is a white ring: no accent or fill is left behind.
    strokes = [];
    fills = [];
    act(() => painter.current!.settle());
    expect(fills).toEqual([]);
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes.every((s) => s.style === "#ffffff" && s.op === "source-over")).toBe(true);
  });

  it("draws the accent ring as the pile lights, or fades it in whole in reduced motion", () => {
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={PILE} matching={SAME} />);
    act(() => painter.current!.settle());
    const accent = () => strokes.filter((s) => s.style === "#ffd21f");
    strokes = [];
    fills = [];
    // Before the light starts, the pile looks as it did: no fill, no ring.
    act(() => painter.current!.light(lightAt(0, "full")));
    expect(accent()).toEqual([]);
    expect(fills).toEqual([]);
    strokes = [];
    fills = [];
    const tau = lightAt(PILE_LIGHT.tauMs, "full");
    act(() => painter.current!.light(tau));
    expect(accent().map((s) => s.sweep)).toEqual([0.63, 0.63]);
    for (const fill of fills) expect(fill.alpha).toBeCloseTo(tau.match * (tau.glow / 0.18), 6);
    document.documentElement.dataset.motion = "reduce";
    try {
      strokes = [];
      act(() => painter.current!.light(lightAt(75, "reduce")));
      expect(accent().map((s) => [s.sweep, s.alpha])).toEqual([
        [1, 0.5],
        [1, 0.5],
      ]);
    } finally {
      delete document.documentElement.dataset.motion;
    }
  });

  it("marks the first frame after a land in which the pile looks different", () => {
    const painter = createRef<RecordLayerHandle>();
    render(<RecordLayer ref={painter} points={PILE} matching={SAME} />);
    markLand();
    act(() => painter.current!.light(lightAt(0, "full")));
    expect(performance.getEntriesByName(PILE_LIT_MARK, "mark")).toHaveLength(0);
    act(() => painter.current!.light(lightAt(16, "full")));
    expect(performance.getEntriesByName(PILE_LIT_MARK, "mark")).toHaveLength(1);
  });

  it("shows counts only beside lit spots while the pile is lit", () => {
    const painter = createRef<RecordLayerHandle>();
    const stacked: Pt[] = [
      [1, 2],
      [1, 2],
      [-20, 4],
      [-20, 4],
      [-20, 4],
    ];
    render(
      <RecordLayer ref={painter} points={stacked} matching={[true, true, false, false, false]} />,
    );
    act(() => painter.current!.settle());
    expect([...document.querySelectorAll("[data-spot-count]")].map((l) => l.textContent)).toEqual([
      "3",
      "2",
    ]);
    act(() => painter.current!.light(lightAt(pileLightMs("full"), "full")));
    expect([...document.querySelectorAll("[data-spot-count]")].map((l) => l.textContent)).toEqual([
      "2",
    ]);
  });

  it("counts the marks it draws while lit, where a match and the rest share no mark", () => {
    const painter = createRef<RecordLayerHandle>();
    // Two crashes at one spot, one of them a match: one mark settled, two marks lit.
    const pair: Pt[] = [
      [1, 2],
      [1, 2],
    ];
    render(<RecordLayer ref={painter} points={pair} matching={[true, false]} />);
    act(() => painter.current!.settle());
    expect(screen.getByTestId("record-layer")).toHaveAttribute(
      "aria-label",
      "2 crashes on file, drawn as one mark.",
    );
    act(() => painter.current!.light(lightAt(pileLightMs("full"), "full")));
    expect(screen.getByTestId("record-layer")).toHaveAttribute(
      "aria-label",
      "2 crashes on file, drawn as 2 marks; nearby crashes share a mark. The largest mark holds 1.",
    );
  });
});

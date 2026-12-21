import { render, screen } from "@testing-library/react";
import { gsap } from "gsap";
import { afterEach, describe, expect, it, vi } from "vitest";
import { arrowParts } from "../corner/arrow";
import type { PlacedMove } from "../kernel/place";
import { cornerProbe, resetProbe } from "../motion/probe";
import { lerpArc } from "../motion/timeline";
import { LiveWords } from "./LiveWords";
import { VoiceArrow } from "./VoiceArrow";

// TEST DATA: a made-up arrow path in metres, not a kernel result.
function move(fromLeg: string, toLeg: string, dx = 0): PlacedMove {
  const arc: number[] = [];
  for (let i = 0; i < 24; i++) arc.push(-30 + i * 2 + dx, i < 12 ? -3 : -3 + (i - 11) * 2);
  return { fromLeg, toLeg, arc };
}

afterEach(() => {
  resetProbe();
  vi.restoreAllMocks();
});

describe("VoiceArrow", () => {
  it("draws each arrow in three parts with its engine label, a draft dashed", () => {
    render(<VoiceArrow moves={[move("roosevelt-w", "halsted-n")]} look="draft" engine="voice" />);
    const arrow = screen.getByTestId("voice-arrow");
    expect(arrow).toHaveAttribute("data-look", "draft");
    expect(arrow).toHaveAttribute("data-engine", "voice");
    const parts = arrow.querySelectorAll("[data-segment]");
    expect([...parts].map((p) => p.getAttribute("data-segment"))).toEqual([
      "approach",
      "turn",
      "exit",
    ]);
    expect(parts[0].getAttribute("stroke-dasharray")).not.toBeNull();
    expect(screen.getByText("Voice")).toBeInTheDocument();
  });

  it("labels a recorded example as one", () => {
    render(<VoiceArrow moves={[move("roosevelt-w", "halsted-n")]} look="solid" engine="replay" />);
    expect(screen.getByText("Recorded example")).toBeInTheDocument();
  });

  it("draws one arrow per option when the words allow more than one approach", () => {
    render(
      <VoiceArrow
        moves={[move("roosevelt-w", "halsted-n"), move("roosevelt-e", "halsted-s", 5)]}
        look="draft"
        engine="typed"
      />,
    );
    expect(
      screen.getAllByTestId("arrow-path").map((path) => path.getAttribute("data-from-leg")),
    ).toEqual(["roosevelt-w", "roosevelt-e"]);
  });

  // The first frame of arrow.follow is drawn before paint; the tween moves on from it later.
  const drawn = () =>
    [...screen.getByTestId("voice-arrow").querySelectorAll("[data-segment]")].map((p) =>
      p.getAttribute("d"),
    );
  /** Plays the tweens running now to their end, as time does on a real page. */
  const settle = () =>
    gsap.globalTimeline.getChildren(false, true, false).forEach((t) => t.progress(1));

  it.each([
    ["the second", 1],
    ["the first", 0],
  ])("starts %s option, once chosen, from its own drawing, never from another option's", (_, i) => {
    const options = [move("roosevelt-e", "halsted-s", 40), move("roosevelt-w", "halsted-n")];
    const chosen = options[i];
    const { rerender } = render(<VoiceArrow moves={options} look="draft" engine="typed" />);
    settle();
    rerender(<VoiceArrow moves={[chosen]} look="solid" engine="typed" />);
    expect(drawn()).toEqual(arrowParts(chosen.arc).map((p) => p.d));
  });

  it("moves one arrow from where it was to where a new reading puts it", () => {
    const before = move("roosevelt-w", "halsted-n");
    const { rerender } = render(<VoiceArrow moves={[before]} look="draft" engine="voice" />);
    settle();
    rerender(
      <VoiceArrow moves={[move("roosevelt-e", "halsted-s", 40)]} look="draft" engine="voice" />,
    );
    expect(drawn()).toEqual(arrowParts(before.arc).map((p) => p.d));
  });

  it("keeps an arrow that stays where it is, and moves a new one from the one going away", () => {
    const [going, staying, coming] = [0, 40, 80].map((dx, i) => move(`leg-${i}`, "halsted-n", dx));
    const { rerender } = render(
      <VoiceArrow moves={[going, staying]} look="draft" engine="voice" />,
    );
    settle();
    rerender(<VoiceArrow moves={[staying, coming]} look="draft" engine="voice" />);
    expect(drawn()).toEqual([staying, going].flatMap((m) => arrowParts(m.arc).map((p) => p.d)));
  });

  it("lands the arrow it is given, even while another one was still moving", () => {
    const east = move("roosevelt-e", "halsted-s", 40);
    const west = move("roosevelt-w", "halsted-n");
    const { rerender } = render(<VoiceArrow moves={[east]} look="draft" engine="voice" />);
    // No settle: east's follow is still running when a landing for west arrives.
    rerender(<VoiceArrow moves={[west]} look="landed" engine="voice" />);
    expect(drawn()).toEqual(arrowParts(west.arc).map((p) => p.d));
    settle();
    expect(drawn()).toEqual(arrowParts(west.arc).map((p) => p.d));
  });

  it("lands an arrow still moving at the end of its own path", () => {
    const west = move("roosevelt-w", "halsted-n");
    const { rerender } = render(<VoiceArrow moves={[west]} look="solid" engine="typed" />);
    rerender(<VoiceArrow moves={[west]} look="landed" engine="typed" />);
    expect(drawn()).toEqual(arrowParts(west.arc).map((p) => p.d));
    // A landing ends the follow at its path, so the follow counts as run (e2e timing reads it).
    expect(cornerProbe().motion.find((m) => m.name === "arrow.follow")?.endedAt).toEqual(
      expect.any(Number),
    );
  });

  it("grows a new telling's arrow from its own start, never out of the saved arrow", () => {
    const saved = move("skip-spann-e", "frey-sw", 40);
    const told = move("frey-n", "skip-spann-e");
    const { rerender } = render(<VoiceArrow moves={[saved]} look="landed" engine="tap" />);
    rerender(<VoiceArrow moves={[told]} look="solid" engine="typed" />);
    expect(drawn()).toEqual(arrowParts(lerpArc(null, told.arc, 0)).map((p) => p.d));
  });

  it("keeps a saved arrow where it is when the next telling draws the same arrow", () => {
    const saved = move("roosevelt-w", "halsted-n");
    const { rerender } = render(<VoiceArrow moves={[saved]} look="landed" engine="typed" />);
    rerender(<VoiceArrow moves={[saved]} look="solid" engine="typed" />);
    expect(drawn()).toEqual(arrowParts(saved.arc).map((p) => p.d));
  });

  it("still moves one reading to the next inside the telling after a saved one", () => {
    const first = move("leg-a", "halsted-n");
    const { rerender } = render(
      <VoiceArrow moves={[move("leg-s", "halsted-s", 80)]} look="landed" engine="voice" />,
    );
    rerender(<VoiceArrow moves={[first]} look="draft" engine="voice" />);
    settle();
    rerender(<VoiceArrow moves={[move("leg-b", "halsted-s", 40)]} look="draft" engine="voice" />);
    expect(drawn()).toEqual(arrowParts(first.arc).map((p) => p.d));
  });

  it("grows an arrow that comes back from its own start, after a move away was cut short", async () => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const stays = move("leg-a", "halsted-n");
    const back = move("leg-b", "halsted-s", 40);
    const { rerender } = render(<VoiceArrow moves={[stays, back]} look="draft" engine="voice" />);
    // Real time, so GSAP's own ticker runs: a new reading arrives mid-motion, then the old returns.
    await wait(80);
    rerender(<VoiceArrow moves={[stays]} look="draft" engine="voice" />);
    await wait(250);
    rerender(<VoiceArrow moves={[stays, back]} look="draft" engine="voice" />);
    expect(drawn().slice(3)).toEqual(arrowParts(lerpArc(null, back.arc, 0)).map((p) => p.d));
  });

  it("lights the parts of the arrow that lit words moved", () => {
    render(
      <VoiceArrow
        moves={[move("roosevelt-w", "halsted-n")]}
        look="solid"
        engine="voice"
        litSegments={new Set(["turn"])}
      />,
    );
    const lit = screen.getByTestId("voice-arrow").querySelectorAll("[data-lit]");
    expect([...lit].map((p) => p.getAttribute("data-segment"))).toEqual(["turn"]);
  });

  it("lands with arrow.land and a ring at its tip", () => {
    render(<VoiceArrow moves={[move("roosevelt-w", "halsted-n")]} look="landed" engine="typed" />);
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed");
    expect(screen.getByTestId("land-ring")).toBeInTheDocument();
    expect(cornerProbe().motion.map((m) => m.name)).toContain("arrow.land");
  });

  it("draws nothing with no arrow", () => {
    render(<VoiceArrow moves={[]} look="draft" engine="voice" />);
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
  });
});

describe("LiveWords", () => {
  it("shows final words in ink, the rest dim, and marks each lit word's arrow part", () => {
    const words = ["a", "car", "turning", "left"].map((text, i) => ({
      text,
      start: i * 300,
      end: i * 300 + 250,
      confidence: 0.9,
      word_is_final: i < 3,
    }));
    render(<LiveWords words={words} segments={new Map([[2, "turn"]])} />);
    expect(screen.getByText("a")).toHaveClass("text-ink");
    expect(screen.getByText("left")).toHaveClass("text-ink-dim");
    expect(screen.getByText("turning")).toHaveAttribute("data-segment", "turn");
    expect(screen.getByText("car")).not.toHaveAttribute("data-segment");
  });

  it("shows nothing with no words", () => {
    const { container } = render(<LiveWords words={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

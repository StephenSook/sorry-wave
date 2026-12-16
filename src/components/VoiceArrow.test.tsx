import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlacedMove } from "../kernel/place";
import { cornerProbe, resetProbe } from "../motion/probe";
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
    expect(screen.getAllByTestId("arrow-path")).toHaveLength(2);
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

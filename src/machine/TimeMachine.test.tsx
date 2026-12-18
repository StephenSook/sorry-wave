import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TimeMachine from "./TimeMachine";
import type { HazeState } from "./driver";
import { HAZE_WORDS } from "./words";
import { RATING_WORDS } from "../test/ratingWords";

type SceneProps = {
  setLidarCorner: (slug: string) => void;
  haze: boolean;
  setHaze: (haze: { corner: string; state: HazeState }) => void;
};
type CanvasProps = { children: ReactElement<SceneProps> };
const canvas = vi.fn<(props: CanvasProps) => null>(() => null);
vi.mock("@react-three/fiber", () => ({
  Canvas: (props: CanvasProps) => canvas(props),
}));
vi.mock("./useHistory", () => ({
  useHistory: () => ({
    pile: {
      corner: {
        title: "Chastain Road",
        windowStart: "2020-01-01",
        windowEnd: "2021-01-01",
        radiusM: 40,
        sourceKind: "dots",
        attribution: ["Source: Georgia DOT Crash Data Dashboard", "Additional note"],
      },
      records: [{ _id: "dot", x: 0, y: 0, date: "2020-12-24" }],
    },
    live: { neighboursPublic: 0 },
  }),
}));

it("keeps the legend and Georgia credit visible with Sources closed", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  render(<TimeMachine corner="ga-chastain-frey" fail={vi.fn()} />);
  expect(screen.getByText("Higher is later.")).toBeVisible();
  expect(screen.getByText("Arrow: approach.")).toBeVisible();
  expect(screen.getByText("Dot: location only.")).toBeVisible();
  const credit = screen.getByText(/Georgia DOT/);
  expect(credit).toBeVisible();
  expect(credit).toHaveClass("max-w-[70ch]");
  expect(screen.getByText("Additional note")).not.toBeVisible();
  expect(screen.queryByText(/neighbors/)).toBeNull();
});

it("credits a loaded scan only under Sources and only for its corner", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const fail = vi.fn();
  const { rerender } = render(<TimeMachine corner="ga-chastain-frey" fail={fail} />);
  const credit = "Lidar: USGS 3D Elevation Program (public domain)";
  expect(screen.queryByText(credit)).toBeNull();
  const { children } = canvas.mock.lastCall![0];
  act(() => children.props.setLidarCorner("ga-chastain-frey"));
  expect(screen.getByText(credit)).not.toBeVisible();
  fireEvent.click(screen.getByText("Sources"));
  expect(screen.getByText(credit)).toBeVisible();
  expect(screen.getByText("Additional note")).toBeVisible();
  rerender(<TimeMachine corner="chi-halsted-roosevelt" fail={fail} />);
  expect(screen.queryByText(credit)).toBeNull();
});

it("offers the haze only where it draws, labels it, and never rates the corner", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const fail = vi.fn();
  const { rerender } = render(<TimeMachine corner="ga-chastain-frey" fail={fail} />);
  const scene = () => canvas.mock.lastCall![0].children.props;
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(scene().haze).toBe(false);
  act(() => scene().setHaze({ corner: "ga-chastain-frey", state: "ready" }));
  const box = screen.getByRole("checkbox", { name: HAZE_WORDS.label });
  expect(box).not.toBeChecked();
  expect(screen.getByText(HAZE_WORDS.note)).not.toBeVisible();
  // A screen reader hears "not a safety rating" with the box, before and after ticking it.
  expect(box).toHaveAccessibleDescription(HAZE_WORDS.note);
  fireEvent.click(box);
  expect(box).toBeChecked();
  expect(scene().haze).toBe(true);
  expect(screen.getByText(HAZE_WORDS.note)).toBeVisible();
  expect(box).toHaveAccessibleDescription(HAZE_WORDS.note);
  expect(document.body.textContent).not.toMatch(RATING_WORDS);
  // The color never stands alone: the canvas says what the gold haze is.
  expect(scene()).toHaveProperty("summary", expect.stringContaining("Haze: where crash reports"));
  fireEvent.click(box);
  expect(scene().haze).toBe(false);
  expect(screen.getByText(HAZE_WORDS.note)).not.toBeVisible();
  // Another corner's GPU check never shows this corner's switch.
  rerender(<TimeMachine corner="chi-halsted-roosevelt" fail={fail} />);
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("takes the haze switch away and says why when the haze cannot be drawn", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  render(<TimeMachine corner="ga-chastain-frey" fail={vi.fn()} />);
  const scene = () => canvas.mock.lastCall![0].children.props;
  act(() => scene().setHaze({ corner: "ga-chastain-frey", state: "ready" }));
  fireEvent.click(screen.getByRole("checkbox", { name: HAZE_WORDS.label }));
  expect(scene().haze).toBe(true);
  act(() => scene().setHaze({ corner: "ga-chastain-frey", state: "lost" }));
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText(HAZE_WORDS.note)).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(HAZE_WORDS.lost);
  expect(scene().haze).toBe(false);
  expect(document.body.textContent).not.toMatch(RATING_WORDS);
});

import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TimeMachine from "./TimeMachine";

type CanvasProps = { children: ReactElement<{ setLidarCorner: (slug: string) => void }> };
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

import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TimeMachine from "./TimeMachine";

vi.mock("@react-three/fiber", () => ({ Canvas: () => null }));
vi.mock("./useHistory", () => ({
  useHistory: () => ({
    pile: {
      corner: {
        title: "Chastain Road",
        windowStart: "2020-01-01",
        windowEnd: "2021-01-01",
        radiusM: 40,
        sourceKind: "dots",
        attribution: ["Source: Georgia DOT GeoPI crash data", "Additional note"],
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

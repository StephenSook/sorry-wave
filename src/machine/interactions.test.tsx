import { useLayoutEffect, type ReactElement, type RefObject } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Glyph } from "./glyphs";
import { YearsView } from "./SeeTheYears";
import { useYearsLand } from "./yearsLand";
import TimeMachine from "./TimeMachine";

vi.mock("./useHistory", () => ({
  useHistory: () => ({
    pile: {
      corner: {
        title: "Halsted and Roosevelt",
        windowStart: "2015-01-01",
        windowEnd: "2016-01-01",
        radiusM: 40,
        sourceKind: "arrows",
        legs: [{ legId: "halsted-s", bearingDeg: 180 }],
        attribution: [],
      },
      records: [
        {
          _id: "record",
          x: 12.2,
          y: -24.99,
          date: "2015-09-23",
          movementKey: "halsted-s:STRAIGHT",
          otherMovements: ["halsted-s:LEFT"],
        },
      ],
    },
    live: { neighboursPublic: 0 },
  }),
}));

// Stand in for the canvas driver. Both focus and scrub update the range in milliseconds.
function showDate(time: number) {
  const range = screen.getByRole<HTMLInputElement>("slider");
  range.valueAsNumber = time;
}
const controller = {
  focus: (g: Glyph) => showDate(g.occurredAt),
  scrub: showDate,
  select: vi.fn(),
};
type Scene = ReactElement<{ controllerRef: RefObject<typeof controller | null> }>;
vi.mock("@react-three/fiber", () => ({
  Canvas({ children }: { children: Scene }) {
    const { controllerRef } = children.props;
    useLayoutEffect(() => {
      controllerRef.current = controller;
    }, [controllerRef]);
    return null;
  },
}));

it.each([
  ["ArrowRight", "2015-10-01"],
  ["ArrowLeft", "2015-08-01"],
] as const)("moves one month with %s after selecting a late-month record", (key, expected) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  render(<TimeMachine corner="chi-halsted-roosevelt" fail={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Records" }));
  fireEvent.click(screen.getByRole("button", { name: "2015-09-23" }));
  const slider = screen.getByRole<HTMLInputElement>("slider");
  expect(slider.valueAsNumber).toBe(Date.parse("2015-09-23"));
  fireEvent.keyDown(slider, { key });
  expect(slider.valueAsNumber).toBe(Date.parse(expected));
});

it("labels the preserved Chicago calendar day as a local date", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  render(<TimeMachine corner="chi-halsted-roosevelt" fail={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Records" }));
  expect(screen.getByRole("button", { name: "2015-09-23" })).toBeVisible();
  expect(screen.getAllByRole("columnheader")[0]).toHaveTextContent(/^Local date$/);
});

it("relights the same movement after Clear without a new public record", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("WebGL2RenderingContext", class {});
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ getExtension: () => null } as unknown as WebGL2RenderingContext);
  const slug = "chi-halsted-roosevelt";
  function land() {
    const detail = { slug, movementKey: "halsted-s:STRAIGHT" };
    fireEvent(window, new CustomEvent("bb:arrow-land", { detail }));
  }
  try {
    function Years() {
      return <YearsView corner={slug} land={useYearsLand(slug)} wide={false} fail={() => {}} />;
    }
    render(<Years />);
    await screen.findByRole("slider");
    land();
    fireEvent.click(screen.getByRole("button", { name: /Clear/ }));
    expect(screen.queryByRole("button", { name: /Clear/ })).toBeNull();
    land();
    expect(screen.queryByRole("button", { name: /1 matches.*Clear/ })).toBeVisible();
  } finally {
    context.mockRestore();
  }
});

it("says when a crash matches by another of its vehicles", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const view = (key: string, id: number) => (
    <TimeMachine corner="chi-halsted-roosevelt" land={{ key, id }} fail={vi.fn()} />
  );
  const { rerender } = render(view("halsted-s:LEFT", 1));
  fireEvent.click(screen.getByRole("button", { name: "Records" }));
  expect(screen.getByText("Match: another vehicle in this crash")).toBeVisible();
  expect(screen.getByRole("button", { name: /1 matches.*Clear/ })).toBeVisible();
  rerender(view("halsted-s:STRAIGHT", 2));
  expect(screen.getByText("Match")).toBeVisible();
});

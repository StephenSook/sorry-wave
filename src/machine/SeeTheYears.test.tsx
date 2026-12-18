import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SeeTheYears } from "./SeeTheYears";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./TimeMachine", () => {
  loaded();
  return {
    default: ({ land }: { land?: { key: string; id: number } }) => (
      <>
        <p>Test scene</p>
        <p data-testid="land">{land ? `${land.key} #${land.id}` : "none"}</p>
      </>
    ),
  };
});

it("keeps the page usable when WebGL2 is unavailable", () => {
  render(<SeeTheYears corner="chi-halsted-roosevelt" />);
  expect(screen.getByRole("button", { name: /unavailable/i })).toBeDisabled();
  expect(loaded).not.toHaveBeenCalled();
});

it("waits for a press when core-ready has not fired", async () => {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ getExtension: () => null } as unknown as WebGL2RenderingContext);
  try {
    render(<SeeTheYears corner="chi-halsted-roosevelt" />);
    expect(loaded).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "See the years" });
    expect(toggle).toHaveClass("text-accent");
    fireEvent.click(toggle);
    expect(await screen.findByText("Test scene")).toBeVisible();
    expect(toggle).toHaveClass("text-ink-dim");
    fireEvent.click(screen.getByRole("button", { name: "Hide the years" }));
    expect(toggle).toHaveClass("text-accent");
    expect(screen.queryByText("Test scene")).toBeNull();
  } finally {
    context.mockRestore();
  }
});

it("drops the selection of an arrow that was taken back, and only that arrow", async () => {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ getExtension: () => null } as unknown as WebGL2RenderingContext);
  const land = (slug: string, movementKey: string, id: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent("bb:arrow-land", { detail: { slug, movementKey, id } }));
    });
  const takeBack = (slug: string, id: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent("bb:arrow-taken-back", { detail: { slug, id } }));
    });
  try {
    render(<SeeTheYears corner="chi-halsted-roosevelt" />);
    fireEvent.click(screen.getByRole("button", { name: "See the years" }));
    expect(await screen.findByText("Test scene")).toBeVisible();
    land("chi-halsted-roosevelt", "W:left", "a1");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left #1");
    // Another corner's, or another arrow's, take-back leaves this selection alone.
    takeBack("nyc-atlantic-flatbush", "a1");
    takeBack("chi-halsted-roosevelt", "a0");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left #1");
    takeBack("chi-halsted-roosevelt", "a1");
    expect(screen.getByTestId("land")).toHaveTextContent("none");
    // The next land is a new selection (#2), so a Clear made for #1 cannot hide it.
    land("chi-halsted-roosevelt", "W:left", "a2");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left #2");
    // A newer arrow the same way stays selected when an older one is taken back late.
    land("chi-halsted-roosevelt", "W:left", "a3");
    takeBack("chi-halsted-roosevelt", "a2");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left #3");
  } finally {
    context.mockRestore();
  }
});

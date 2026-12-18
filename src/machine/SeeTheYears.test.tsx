import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SeeTheYears } from "./SeeTheYears";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./TimeMachine", () => {
  loaded();
  return {
    default: ({ land }: { land?: { key: string } }) => (
      <>
        <p>Test scene</p>
        <p data-testid="land">{land?.key ?? "none"}</p>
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

it("drops the selection of an arrow that was taken back", async () => {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ getExtension: () => null } as unknown as WebGL2RenderingContext);
  const send = (type: string, slug: string, movementKey: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent(type, { detail: { slug, movementKey } }));
    });
  try {
    render(<SeeTheYears corner="chi-halsted-roosevelt" />);
    fireEvent.click(screen.getByRole("button", { name: "See the years" }));
    expect(await screen.findByText("Test scene")).toBeVisible();
    send("bb:arrow-land", "chi-halsted-roosevelt", "W:left");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left");
    // Another corner's, or another arrow's, take-back leaves this selection alone.
    send("bb:arrow-taken-back", "nyc-atlantic-flatbush", "W:left");
    send("bb:arrow-taken-back", "chi-halsted-roosevelt", "E:right");
    expect(screen.getByTestId("land")).toHaveTextContent("W:left");
    send("bb:arrow-taken-back", "chi-halsted-roosevelt", "W:left");
    expect(screen.getByTestId("land")).toHaveTextContent("none");
  } finally {
    context.mockRestore();
  }
});

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SeeTheYears } from "./SeeTheYears";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./TimeMachine", () => {
  loaded();
  return { default: () => <p>Test scene</p> };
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
    fireEvent.click(screen.getByRole("button", { name: "See the years" }));
    expect(await screen.findByText("Test scene")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Hide the years" }));
    expect(screen.queryByText("Test scene")).toBeNull();
  } finally {
    context.mockRestore();
  }
});

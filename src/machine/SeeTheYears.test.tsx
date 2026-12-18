import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { YearsView } from "./SeeTheYears";
import { useYearsLand, yearsSupported } from "./yearsLand";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./TimeMachine", () => {
  loaded();
  return {
    default: ({ wide }: { wide?: boolean }) => <p>Test scene{wide ? " (wide)" : ""}</p>,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("says the years view cannot be drawn without WebGL2", () => {
  expect(yearsSupported()).toBe(false);
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  expect(yearsSupported()).toBe(false);
});

it("says it can when a WebGL2 context opens", () => {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    getExtension: () => null,
  } as unknown as WebGL2RenderingContext);
  expect(yearsSupported()).toBe(true);
});

it("loads the 3D code only when the view is drawn, in the drawing's square while it loads", async () => {
  expect(loaded).not.toHaveBeenCalled();
  render(<YearsView corner="chi-halsted-roosevelt" land={undefined} wide fail={() => {}} />);
  expect(screen.getByRole("status")).toHaveClass("aspect-square");
  expect(await screen.findByText("Test scene (wide)")).toBeVisible();
  expect(loaded).toHaveBeenCalledTimes(1);
});

it("drops the selection of an arrow that was taken back, and only that arrow", () => {
  const { result } = renderHook(() => useYearsLand("chi-halsted-roosevelt"));
  const land = (slug: string, movementKey: string, id: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent("bb:arrow-land", { detail: { slug, movementKey, id } }));
    });
  const takeBack = (slug: string, id: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent("bb:arrow-taken-back", { detail: { slug, id } }));
    });
  expect(result.current).toBeUndefined();
  land("chi-halsted-roosevelt", "W:left", "a1");
  expect(result.current).toMatchObject({ key: "W:left", id: 1 });
  // Another corner's, or another arrow's, take-back leaves this selection alone.
  takeBack("nyc-atlantic-flatbush", "a1");
  takeBack("chi-halsted-roosevelt", "a0");
  expect(result.current).toMatchObject({ key: "W:left", id: 1 });
  takeBack("chi-halsted-roosevelt", "a1");
  expect(result.current).toBeUndefined();
  // The next land is a new selection (#2), so a Clear made for #1 cannot hide it.
  land("chi-halsted-roosevelt", "W:left", "a2");
  expect(result.current).toMatchObject({ key: "W:left", id: 2 });
  // A newer arrow the same way stays selected when an older one is taken back late.
  land("chi-halsted-roosevelt", "W:left", "a3");
  takeBack("chi-halsted-roosevelt", "a2");
  expect(result.current).toMatchObject({ key: "W:left", id: 3 });
  // Another corner's land is not this corner's selection.
  land("nyc-atlantic-flatbush", "N:left", "b1");
  expect(result.current).toMatchObject({ key: "W:left", id: 3 });
});

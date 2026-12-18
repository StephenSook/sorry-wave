import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MotionToggle } from "./MotionToggle";

type Listener = (event: { matches: boolean }) => void;

/** Stands in for window.matchMedia. Returns a function that flips the system setting. */
function mockReducedMotion(reduce: boolean) {
  let matches = reduce;
  const listeners = new Set<Listener>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      media: query,
      get matches() {
        return query.includes("prefers-reduced-motion") ? matches : false;
      },
      addEventListener: (_: string, fn: Listener) => listeners.add(fn),
      removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
    })),
  );
  return (next: boolean) => {
    matches = next;
    listeners.forEach((fn) => fn({ matches }));
  };
}

const button = () => screen.getByRole("button", { name: "Motion" });

describe("MotionToggle", () => {
  it("starts reduced when the system asks for reduced motion", () => {
    mockReducedMotion(true);
    render(<MotionToggle />);
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(button()).toHaveTextContent("Reduced");
    expect(document.documentElement.dataset.motion).toBe("reduce");
  });

  it("starts full when the system does not", () => {
    mockReducedMotion(false);
    render(<MotionToggle />);
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(button()).toHaveTextContent("Full");
    expect(document.documentElement.dataset.motion).toBe("full");
  });

  it("keeps one name in both states; aria-pressed alone says which", () => {
    mockReducedMotion(false);
    render(<MotionToggle />);
    expect(button()).toHaveAccessibleName("Motion");
    fireEvent.click(button());
    expect(button()).toHaveAccessibleName("Motion");
    expect(button()).toHaveAttribute("aria-pressed", "false");
  });

  it("starts full when the browser has no matchMedia", () => {
    render(<MotionToggle />);
    expect(button()).toHaveAttribute("aria-pressed", "true");
  });

  it("lets the user override the system setting, and keeps the override", () => {
    mockReducedMotion(true);
    const first = render(<MotionToggle />);
    fireEvent.click(button());
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem("sw:motion")).toBe("full");
    expect(document.documentElement.dataset.motion).toBe("full");

    first.unmount();
    render(<MotionToggle />);
    expect(button()).toHaveAttribute("aria-pressed", "true");
  });

  it("lets the user reduce motion when the system does not ask", () => {
    mockReducedMotion(false);
    render(<MotionToggle />);
    fireEvent.click(button());
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(window.localStorage.getItem("sw:motion")).toBe("reduce");
    expect(document.documentElement.dataset.motion).toBe("reduce");
  });

  it("follows a system change until the user has chosen", () => {
    const setSystem = mockReducedMotion(false);
    render(<MotionToggle />);
    act(() => setSystem(true));
    expect(button()).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button());
    expect(button()).toHaveAttribute("aria-pressed", "true");
    act(() => setSystem(false));
    act(() => setSystem(true));
    expect(button()).toHaveAttribute("aria-pressed", "true");
  });
});

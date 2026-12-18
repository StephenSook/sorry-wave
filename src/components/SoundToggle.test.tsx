import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SoundToggle } from "./SoundToggle";

describe("SoundToggle", () => {
  it("is off by default", () => {
    render(<SoundToggle />);
    const button = screen.getByRole("button", { name: /^Sound\b/ });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveTextContent("Off");
  });

  it("is named by every word it shows, the state included (WCAG 2.5.3)", () => {
    render(<SoundToggle />);
    const button = screen.getByRole("button", { name: /^Sound\b/ });
    expect(button).toHaveAccessibleName("Sound Off");
    fireEvent.click(button);
    expect(button).toHaveAccessibleName("Sound On");
  });

  it("turns on with a press and keeps the choice", () => {
    const first = render(<SoundToggle />);
    fireEvent.click(screen.getByRole("button", { name: /^Sound\b/ }));
    expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveTextContent("On");
    expect(window.localStorage.getItem("sw:sound")).toBe("on");

    first.unmount();
    render(<SoundToggle />);
    expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("turns off again and keeps that too", () => {
    window.localStorage.setItem("sw:sound", "on");
    render(<SoundToggle />);
    fireEvent.click(screen.getByRole("button", { name: /^Sound\b/ }));
    expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(window.localStorage.getItem("sw:sound")).toBe("off");
  });

  it("stays off when the stored value is not one it wrote", () => {
    window.localStorage.setItem("sw:sound", "yes please");
    render(<SoundToggle />);
    expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("still works when storage refuses writes", () => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
    try {
      render(<SoundToggle />);
      fireEvent.click(screen.getByRole("button", { name: /^Sound\b/ }));
      expect(screen.getByRole("button", { name: /^Sound\b/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    } finally {
      Storage.prototype.setItem = setItem;
    }
  });
});

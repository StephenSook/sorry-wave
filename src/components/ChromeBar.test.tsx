import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChromeBar } from "./ChromeBar";

describe("ChromeBar", () => {
  it.each([
    ["ga-chastain-frey", "That corner: Chastain Rd x and Frey Rd"],
    ["nyc-atlantic-flatbush", "That corner: Atlantic Ave x and Flatbush Ave"],
    ["chi-halsted-roosevelt", "That corner: Halsted St x and Roosevelt Rd"],
  ] as const)("names the streets for %s", (corner, text) => {
    render(<ChromeBar route={{ name: "corner", corner }} />);
    const label = screen.getByTestId("corner-label");
    expect(label.textContent).toBe(text);
    expect(within(label).getByRole("link")).toHaveAttribute("href", `/c/${corner}`);
  });

  it("keeps the corner name on the room and stories pages", () => {
    const { unmount } = render(
      <ChromeBar route={{ name: "room", corner: "ga-chastain-frey", room: "r1" }} />,
    );
    expect(screen.getByTestId("corner-label").textContent).toBe(
      "That corner: Chastain Rd x and Frey Rd",
    );
    unmount();
    render(<ChromeBar route={{ name: "stories", corner: "chi-halsted-roosevelt" }} />);
    expect(screen.getByTestId("corner-label").textContent).toBe(
      "That corner: Halsted St x and Roosevelt Rd",
    );
  });

  it("shows no corner name away from a corner", () => {
    render(<ChromeBar route={{ name: "home" }} />);
    expect(screen.queryByTestId("corner-label")).toBeNull();
  });

  it("is a banner with a home link, site links and both toggles", () => {
    render(<ChromeBar route={{ name: "proof" }} />);
    const banner = screen.getByRole("banner");
    const home = within(banner).getByRole("link", { name: "Sorry Wave, home" });
    expect(home).toHaveAttribute("href", "/");
    // The brand mark file, as a plain image the link names.
    const mark = home.querySelector("img");
    expect(mark).toHaveAttribute("src", "/brand/sorry-wave-mark.svg");
    expect(mark).toHaveAttribute("alt", "");
    const nav = within(banner).getByRole("navigation", { name: "Site" });
    expect(within(nav).getByRole("link", { name: "Proof" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "About" })).not.toHaveAttribute("aria-current");
    expect(within(banner).getByRole("button", { name: "Sound" })).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Motion" })).toBeInTheDocument();
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { whatIsReal } from "../../../data/proof";
import { StoriesPage } from "./StoriesPage";

describe("StoriesPage", () => {
  it("names the frame in US spelling, for readers in Georgia", () => {
    render(<StoriesPage corner="ga-chastain-frey" />);
    expect(screen.getByText("Neighbors' stories")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/neighbour/i);
  });

  it("is listed as not built yet on /proof only while it is still a frame", () => {
    const { container } = render(<StoriesPage corner="ga-chastain-frey" />);
    const frame = container.querySelector("[data-pending]");
    const unbuilt = whatIsReal(1, true).find((row) => row.status === "not built yet")?.items;
    // When this page is built, remove its row from data/proof.ts in the same change.
    expect(frame?.textContent).toContain("Neighbors' stories");
    expect(unbuilt).toEqual(["Neighbors' stories page"]);
  });
});

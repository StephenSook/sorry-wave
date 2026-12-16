import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StoriesPage } from "./StoriesPage";

describe("StoriesPage", () => {
  it("names the frame in US spelling, for readers in Georgia", () => {
    render(<StoriesPage corner="ga-chastain-frey" />);
    expect(screen.getByText("Neighbors' stories")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/neighbour/i);
  });
});

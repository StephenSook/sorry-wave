import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CornerName, CornerTitle } from "./CornerName";

describe("CornerName", () => {
  it("shows the x but is read with 'and', since a screen reader says 'ex' for x", () => {
    render(
      <a href="/c/chi-halsted-roosevelt">
        <CornerName corner="chi-halsted-roosevelt" />
      </a>,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAccessibleName("Halsted St and Roosevelt Rd");
    expect(screen.getByText("x")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("CornerTitle", () => {
  it("reads a title from the data the same way", () => {
    render(
      <h3>
        <CornerTitle title="Atlantic Ave x Flatbush Ave" />
      </h3>,
    );
    expect(screen.getByRole("heading")).toHaveAccessibleName("Atlantic Ave and Flatbush Ave");
  });

  it("leaves a title with no crossing as it is", () => {
    render(
      <h3>
        <CornerTitle title="Test corner" />
      </h3>,
    );
    expect(screen.getByRole("heading")).toHaveAccessibleName("Test corner");
  });
});

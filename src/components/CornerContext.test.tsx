import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CORNER_SLUGS } from "../routes/corners";
import { CornerContext } from "./CornerContext";

const name = "What KSU and the county already know";
const closing =
  "Sorry Wave adds what those studies cannot count: the near misses people tell here.";

describe("CornerContext", () => {
  it.each(CORNER_SLUGS.filter((slug) => slug !== "ga-chastain-frey"))(
    "renders nothing at %s",
    (corner) => {
      const { container } = render(<CornerContext corner={corner} />);
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("starts closed at Chastain and Frey and toggles with one button", () => {
    render(<CornerContext corner="ga-chastain-frey" />);
    const button = screen.getByRole("button", { name });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(closing)).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(closing)).toBeVisible();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows only the two sourced statements and the near-miss line", () => {
    const { container } = render(<CornerContext corner="ga-chastain-frey" />);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(
      screen.getByText(
        "KSU has a framework agreement to address traffic operations and pedestrian safety along Frey Road, between Chastain Road and the Skip Spann Connector.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "KSU's October 2025 parking and transportation study evaluated Frey Road from Chastain Road to the Skip Spann Connector, counting turning movements, speeds and pedestrian movements.",
      ),
    ).toBeVisible();

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAccessibleName("KSU Parking and Transportation News, August 2026");
    expect(links[0]).toHaveAttribute(
      "href",
      "https://campus.kennesaw.edu/offices-services/parking/parking-information/parking-news.php",
    );
    expect(links[1]).toHaveAccessibleName(
      "KSU Parking and Transportation Study, October 2025 (copy on GovTribe)",
    );
    expect(links[1]).toHaveAttribute(
      "href",
      "https://govtribe.com/file/government-file/i-ksu-transportation-study-2025-10-1-dot-pdf",
    );
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(container.textContent?.match(/\d+/g)).toEqual(["2026", "2025", "2025"]);
    expect(container).not.toHaveTextContent(/crash/i);
  });
});

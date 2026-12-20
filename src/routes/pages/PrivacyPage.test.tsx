import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import evidence from "../../../scripts/privacy-evidence.json";
import { PrivacyPage } from "./PrivacyPage";
import { SupportPage } from "./SupportPage";

const ISSUES = "https://github.com/StephenSook/sorry-wave/issues";

describe("the privacy page", () => {
  it("has a titled section for each place data goes, each with its own address", () => {
    render(<PrivacyPage />);
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual([
      "A story you save",
      "Your device",
      "Your voice",
      "Text it instead",
      "Errors and timing",
      "Who else gets something",
      "Take it back",
    ]);
    const ids = screen.getAllByRole("region").map((section) => section.id);
    expect(new Set(ids).size).toBe(titles.length);
    expect(ids).not.toContain("");
  });

  // check:claims reads the sentences from the file. This holds it to what the page shows.
  it("shows the sentences check:claims checks, and no other promise", () => {
    const { container } = render(<PrivacyPage />);
    const shown = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(shown).toEqual(evidence.map((entry) => entry.line));
    expect([...container.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "What Sorry Wave keeps, who else gets it, and how to take it back.",
    ]);
  });

  it("says when it was checked and links to its history and to support", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("link", { name: /Last checked December 20, 2026/ })).toHaveAttribute(
      "href",
      "https://github.com/StephenSook/sorry-wave/commits/main/src/routes/pages/PrivacyPage.tsx",
    );
    expect(screen.getByRole("link", { name: "Get support" })).toHaveAttribute("href", "/support");
  });

  it("names the one exception to private words", () => {
    render(<PrivacyPage />);
    const stories = screen.getByRole("region", { name: "A story you save" });
    expect(within(stories).getByText(/Your words are not public/)).toHaveTextContent(
      "One exception: in a judge room",
    );
  });
});

describe("the support page", () => {
  it("sends people to the repository's issues", () => {
    render(<SupportPage />);
    expect(screen.getByRole("link", { name: "Open an issue" })).toHaveAttribute("href", ISSUES);
    expect(screen.getByRole("link", { name: "Read the privacy page" })).toHaveAttribute(
      "href",
      "/privacy",
    );
  });

  it("asks for no story details, since issues are public", () => {
    const { container } = render(<SupportPage />);
    expect(container).toHaveTextContent('open an issue that says only "take back request"');
    expect(container).not.toHaveTextContent(/give the|which street|the month/i);
  });

  it("sends a security problem to the private form, not to an issue", () => {
    render(<SupportPage />);
    expect(screen.getByRole("link", { name: "Report it privately on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/StephenSook/sorry-wave/security/advisories/new",
    );
  });

  it("gives the address first, with no account needed, and says nothing about email without one", () => {
    const { container, rerender } = render(<SupportPage email={null} />);
    expect(container).not.toHaveTextContent(/write to|e-?mail|@/i);
    expect(container).toHaveTextContent("Something wrong, or a question? Open an issue on GitHub.");
    rerender(<SupportPage />);
    expect(container).toHaveTextContent(
      "Something wrong, or a question? Write to stephensookra@gmail.com. You need no account for that. Or open an issue on GitHub. You need a free GitHub account.",
    );
    expect(container).toHaveTextContent(
      'write to us, or open an issue that says only "take back request"',
    );
    expect(screen.getByRole("link", { name: "stephensookra@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:stephensookra@gmail.com",
    );
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RATING_WORDS } from "../test/ratingWords";
import { CornerWork } from "./CornerWork";

type Work = {
  checkedAt: number | null;
  rows: { title: string; agency: string; sentence: string; url: string; fetchedAt: number }[];
};
let work: Work | undefined;
const queried: { name: string; args: unknown }[] = [];
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    queried.push({ name: getFunctionName(ref), args });
    return work;
  },
}));

// Midday UTC, so the date reads the same in every US time zone and in CI.
const READ = Date.UTC(2026, 11, 18, 17);
const ROW = {
  title: "Fast Buses: NYC DOT Begins Reconstruction of Flatbush Avenue",
  agency: "NYC DOT",
  sentence:
    "NYC DOT today began rebuilding Flatbush Avenue between Grand Army Plaza and Atlantic Avenue with center-running bus lanes.",
  url: "https://www.nyc.gov/html/dot/html/pr2026/nyc-dot-flatbush.shtml",
  fetchedAt: READ,
};
const name = "Who is already working on this corner";

beforeEach(() => {
  work = undefined;
  queried.length = 0;
});

describe("CornerWork", () => {
  it("starts closed and asks for nothing until it is opened", () => {
    render(<CornerWork corner="nyc-atlantic-flatbush" />);
    const button = screen.getByRole("button", { name });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(queried).toEqual([]);
  });

  it("lists each official page: its title as a link, the agency, its own sentence and the date read", async () => {
    work = { checkedAt: READ, rows: [ROW] };
    render(<CornerWork corner="nyc-atlantic-flatbush" />);
    fireEvent.click(screen.getByRole("button", { name }));

    const link = await screen.findByRole("link", { name: ROW.title });
    expect(link).toHaveAttribute("href", ROW.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(ROW.sentence)).toBeVisible();
    expect(screen.getByText("NYC DOT, www.nyc.gov, read Dec 18, 2026")).toBeVisible();
    expect(queried).toEqual([{ name: "cornerWork:list", args: { slug: "nyc-atlantic-flatbush" } }]);
  });

  it("says plainly when the official pages had nothing", async () => {
    work = { checkedAt: READ, rows: [] };
    render(<CornerWork corner="chi-halsted-roosevelt" />);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(
      await screen.findByText("Nothing on official agency pages yet. Checked Dec 18, 2026."),
    ).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says so when no search has run for the corner yet", async () => {
    work = { checkedAt: null, rows: [] };
    render(<CornerWork corner="ga-frey-skipspann" />);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(await screen.findByText("Not checked yet.")).toBeVisible();
  });

  it("never rates or ranks the corner in its own words", async () => {
    for (const shown of [
      { checkedAt: READ, rows: [ROW] },
      { checkedAt: READ, rows: [] },
      { checkedAt: null, rows: [] },
    ]) {
      work = shown;
      const { container, unmount } = render(<CornerWork corner="nyc-atlantic-flatbush" />);
      fireEvent.click(screen.getByRole("button", { name }));
      await screen.findAllByText(/./, { selector: "section p" });
      expect(container.textContent).not.toMatch(RATING_WORDS);
      unmount();
    }
  });
});

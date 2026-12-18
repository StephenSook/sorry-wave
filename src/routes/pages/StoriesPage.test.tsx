// The stories page over a mocked list. Every story below is TEST DATA written for these tests.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Id } from "../../../convex/_generated/dataModel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import { StoriesPage } from "./StoriesPage";
import { storyMonth, storySentence, STORIES_PER_PAGE, type Story } from "./storyWords";

const { paginated } = vi.hoisted(() => ({ paginated: vi.fn() }));
vi.mock("convex/react", () => ({ usePaginatedQuery: paginated }));

const CHI = "chi-halsted-roosevelt";
const story = (id: string, extra: Partial<Story> = {}): Story => ({
  id: id as Id<"accounts">,
  monthBucket: "2026-12",
  fromLeg: "roosevelt-w",
  movement: "LEFT",
  ...extra,
});
const loadMore = vi.fn();
function list(results: Story[], status: string) {
  paginated.mockReturnValue({ results, status, loadMore, isLoading: false });
}

beforeEach(() => {
  paginated.mockReset();
  loadMore.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("StoriesPage", () => {
  it("asks for the corner's stories, a page at a time", async () => {
    list([], "Exhausted");
    render(<StoriesPage corner={CHI} connected />);
    await waitFor(() => expect(paginated).toHaveBeenCalled());
    expect(paginated).toHaveBeenCalledWith(
      api.stories.list,
      { cornerSlug: CHI },
      { initialNumItems: STORIES_PER_PAGE },
    );
  });

  it("lists each story with its month and its arrow in words, newest first as given", async () => {
    list(
      [
        story("b"),
        story("a", { movement: "STRAIGHT", fromLeg: "halsted-n", monthBucket: "2026-11" }),
      ],
      "Exhausted",
    );
    render(<StoriesPage corner={CHI} connected />);
    const items = await screen.findAllByRole("listitem");
    expect(items.map((li) => li.dataset.story)).toEqual(["b", "a"]);
    expect(items[0]).toHaveTextContent("Told in December 2026");
    expect(items[0]).toHaveTextContent("Coming from the west on Roosevelt Rd, turning left.");
    expect(items[1]).toHaveTextContent("Told in November 2026");
    expect(items[1]).toHaveTextContent("Coming from the north on Halsted St, going straight.");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(screen.getByText("2 stories shown, all of them.")).toBeInTheDocument();
  });

  it("says plainly when no story is public yet, and links back to tell one", async () => {
    list([], "Exhausted");
    render(<StoriesPage corner={CHI} connected />);
    expect(
      await screen.findByText(
        "No stories are public here yet. When someone chooses to share theirs, it shows up here.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tell what happened" })).toHaveAttribute(
      "href",
      `/c/${CHI}`,
    );
    expect(document.body.textContent).not.toMatch(/not built yet/i);
  });

  it("says how a story becomes public, in US spelling", async () => {
    list([], "Exhausted");
    render(<StoriesPage corner="ga-chastain-frey" connected />);
    await screen.findByText(/No stories are public/);
    expect(document.body).toHaveTextContent(
      "A story shows here after the person who told it agrees to share it and the corner clerk publishes it.",
    );
    expect(document.body.textContent).not.toMatch(/neighbour/i);
  });

  it("reads the next page with Show more, says so, and moves focus to the first new story", async () => {
    list([story("a")], "CanLoadMore");
    const { rerender } = render(<StoriesPage corner={CHI} connected />);
    const more = await screen.findByRole("button", { name: "Show more" });
    more.focus();
    fireEvent.click(more);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(loadMore).toHaveBeenCalledWith(STORIES_PER_PAGE);
    list([story("a")], "LoadingMore");
    rerender(<StoriesPage corner={CHI} connected />);
    // The button keeps focus while it waits, and a second press asks for nothing more.
    const waiting = screen.getByRole("button", { name: "Loading..." });
    expect(waiting).toHaveAttribute("aria-disabled", "true");
    expect(waiting).toHaveFocus();
    fireEvent.click(waiting);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Loading more stories.")).toBeInTheDocument();
    list([story("a"), story("b")], "CanLoadMore");
    rerender(<StoriesPage corner={CHI} connected />);
    const items = screen.getAllByRole("listitem");
    await waitFor(() => expect(items[1]).toHaveFocus());
    expect(screen.getByText("2 stories shown.")).toBeInTheDocument();
  });

  it("reads on by itself when a loaded range empties out but more remain", async () => {
    list([], "CanLoadMore");
    render(<StoriesPage corner={CHI} connected />);
    await waitFor(() => expect(loadMore).toHaveBeenCalledWith(STORIES_PER_PAGE));
    expect(screen.getByRole("status")).toHaveTextContent("Loading stories...");
    expect(screen.queryByText(/No stories are public/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows that it is loading before the first page arrives", async () => {
    list([], "LoadingFirstPage");
    render(<StoriesPage corner={CHI} connected />);
    await waitFor(() => expect(paginated).toHaveBeenCalled());
    expect(screen.getByRole("status")).toHaveTextContent("Loading stories...");
    expect(screen.queryByText(/No stories are public/)).toBeNull();
  });

  it("asks for nothing in a build with no backend", () => {
    render(<StoriesPage corner={CHI} connected={false} />);
    expect(paginated).not.toHaveBeenCalled();
    expect(
      screen.getByText("This build has no backend, so it has no stories to list."),
    ).toBeInTheDocument();
  });

  it("keeps the page when the list fails to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    paginated.mockImplementation(() => {
      throw new Error("TEST DATA: the query failed");
    });
    render(<StoriesPage corner={CHI} connected />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The stories did not load.");
    expect(screen.getByRole("heading", { level: 1, name: "Stories" })).toBeInTheDocument();
  });
});

describe("story words", () => {
  it("names the month, never a day", () => {
    expect(storyMonth("2026-01")).toBe("January 2026");
    expect(storyMonth("not a month")).toBe("not a month");
  });

  it("says the approach and each turn, and guesses no party", () => {
    expect(storySentence(CHI, story("a", { movement: "RIGHT" }))).toBe(
      "Coming from the west on Roosevelt Rd, turning right.",
    );
    expect(storySentence(CHI, story("a", { movement: "U_TURN" }))).toBe(
      "Coming from the west on Roosevelt Rd, making a U-turn.",
    );
  });
});

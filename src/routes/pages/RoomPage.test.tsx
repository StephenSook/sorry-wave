import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomPage } from "./RoomPage";

// The room query fails here on purpose, as it does for a room code that is no room's id.
vi.mock("convex/react", () => ({
  useQuery: () => {
    throw new Error("TEST: the room query failed");
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("RoomPage", () => {
  it("keeps the page and says the room did not load when the query throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gone", { status: 500 })),
    );
    render(<RoomPage corner="chi-halsted-roosevelt" room="not-a-room" connected />);
    expect(await screen.findByText("This room did not load.")).toBeInTheDocument();
    expect(screen.queryByText("not-a-room")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Halsted St x and Roosevelt Rd",
    );
    expect(screen.getByTestId("stage")).toBeInTheDocument();
  });
});

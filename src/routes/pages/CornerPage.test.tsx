import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CornerPage } from "./CornerPage";

// The records query fails here on purpose; no backend is called.
vi.mock("convex/react", () => ({
  useQuery: () => {
    throw new Error("TEST: the records query failed");
  },
  useAction: () => vi.fn(),
  useMutation: () => vi.fn(async () => ({ ok: true })),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CornerPage", () => {
  it("keeps the page and says the records did not load when the query throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gone", { status: 500 })),
    );
    render(<CornerPage corner="chi-halsted-roosevelt" connected />);
    expect(screen.getByText("Records did not load.")).toBeInTheDocument();
    expect(screen.getByTestId("stage")).toBeInTheDocument();
  });
});

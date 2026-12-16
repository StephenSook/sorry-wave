import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedApp, UnconfiguredApp } from "./App";

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery }));

describe("home page", () => {
  beforeEach(() => {
    useQuery.mockReset();
  });

  it("shows the project name", () => {
    useQuery.mockReturnValue(undefined);
    render(<ConnectedApp />);
    expect(screen.getByRole("heading", { name: "Sorry Wave" })).toBeInTheDocument();
  });

  it("shows connecting while the health query is loading", () => {
    useQuery.mockReturnValue(undefined);
    render(<ConnectedApp />);
    const status = screen.getByTestId("backend-status");
    expect(status).toHaveAttribute("data-state", "connecting");
    expect(status).toHaveTextContent("Backend: connecting");
  });

  it("shows ok when the health query answers", () => {
    useQuery.mockReturnValue({ ok: true, lastCheckedAt: null });
    render(<ConnectedApp />);
    const status = screen.getByTestId("backend-status");
    expect(status).toHaveAttribute("data-state", "ok");
    expect(status).toHaveTextContent("Backend: ok");
  });

  it("says the backend is not configured when there is no Convex URL", () => {
    render(<UnconfiguredApp />);
    expect(screen.getByTestId("backend-status")).toHaveAttribute("data-state", "not-configured");
  });
});

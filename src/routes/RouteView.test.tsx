import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RouteView } from "./RouteView";

// The proof page's chunk fails to download, as after a deploy replaced the file.
vi.mock("./pages/ProofPage", () => {
  throw Error("Failed to fetch dynamically imported module");
});

it("says the proof page did not load, under its heading, when its chunk fails", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<RouteView route={{ name: "proof" }} health={{ kind: "not-configured" }} />);
  expect(screen.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Checking snapshots...");
  expect(
    await screen.findByText("The proof page did not load. Reload the page to try again."),
  ).toHaveAttribute("role", "status");
  expect(screen.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  quiet.mockRestore();
});

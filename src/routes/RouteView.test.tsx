import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RouteView } from "./RouteView";

// These pages' chunks fail to download, as after a deploy replaced the files.
const failed = () => {
  throw Error("Failed to fetch dynamically imported module");
};
vi.mock("./pages/ProofPage", () => failed());
vi.mock("./pages/PrivacyPage", () => failed());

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

it("says the privacy page did not load, then shows the support page that did", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const health = { kind: "not-configured" } as const;
  const { rerender } = render(<RouteView route={{ name: "privacy" }} health={health} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  expect(
    await screen.findByText("The privacy page did not load. Reload the page to try again."),
  ).toHaveAttribute("role", "status");
  expect(screen.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
  // One page's failure stays on that page. Support loads the same way, so only its own boundary
  // keeps the failure out.
  rerender(<RouteView route={{ name: "support" }} health={health} />);
  expect(await screen.findByText(/Issues are public/)).toBeVisible();
  expect(screen.queryByText(/did not load/)).toBeNull();
  quiet.mockRestore();
});

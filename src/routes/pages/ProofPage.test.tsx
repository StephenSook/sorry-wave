import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectedApp } from "../../App";
import { api } from "../../../convex/_generated/api";
import { getFunctionName, type FunctionReturnType } from "convex/server";
import manifest from "../../../data/snapshots/chi-halsted-roosevelt/manifest.json";
import { KERNEL_SHA256 } from "../../kernel/artifact";
import { ProofPage } from "./ProofPage";

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery }));

afterEach(() => vi.unstubAllEnvs());

// Test data for the view. A distinctive credit and table item must come from the query.
const slug = "chi-halsted-roosevelt";
const summary: FunctionReturnType<typeof api.proof.summary> = {
  corners: [
    {
      slug,
      title: "Halsted St x Roosevelt Rd",
      city: "Chicago, IL",
      radiusM: manifest.radius_m,
      recordsTotal: manifest.row_count,
      windowStart: manifest.window_start,
      windowEnd: manifest.window_end,
      snapshotSha256: manifest.sha256,
      retrievedAt: manifest.retrieved_at,
      attribution: ["Test credit"],
    },
  ],
  kernelHash: KERNEL_SHA256,
  kernelParity: { slug, matches: true },
  whatIsReal: [{ status: "real", items: ["Test capability"] }],
};

it("renders the live proof query and copyable API commands at /proof", () => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  window.history.replaceState(null, "", "/proof");
  useQuery.mockReturnValueOnce({ ok: true }).mockReturnValue(summary);
  render(<ConnectedApp />);
  expect(useQuery.mock.calls.map(([ref]) => getFunctionName(ref))).toContain("proof:summary");
  const main = screen.getByRole("main");
  for (const value of [
    manifest.row_count,
    `${manifest.radius_m} m`,
    manifest.window_start,
    manifest.window_end,
    manifest.sha256,
    manifest.retrieved_at.slice(0, 10),
    "Test credit",
    KERNEL_SHA256,
    "Kernel parity",
    "Counts match",
  ]) {
    expect(main).toHaveTextContent(String(value));
  }
  expect(within(main).getByRole("table", { name: "What is real" })).toHaveTextContent(
    "Test capability",
  );
  for (const path of ["proof", "stats", `corners/${slug}`, `corners/${slug}/counts`]) {
    expect(screen.getByText(`curl http://127.0.0.1:3211/api/${path}`)).toBeVisible();
  }
});

it("distinguishes a failed parity check from no check and no snapshots", () => {
  const view = render(
    <ProofPage summary={{ ...summary, kernelParity: { slug, matches: false } }} />,
  );
  expect(screen.getByText("Counts differ")).toBeVisible();
  view.rerender(<ProofPage summary={{ ...summary, corners: [], kernelParity: null }} />);
  expect(screen.getByText("No snapshots yet.")).toBeVisible();
  expect(screen.getByText("Not checked")).toBeVisible();
});

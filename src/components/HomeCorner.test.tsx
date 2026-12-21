import { render, screen, waitFor } from "@testing-library/react";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getFunctionName } from "convex/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHICAGO_CREDIT, CHICAGO_DISCLAIMER, OSM_CREDIT } from "../../data/attribution";
import chicagoFile from "../../data/corners/chi-halsted-roosevelt.json";
import { SorryKernel } from "../kernel/api";
import { HomePage } from "../routes/pages/HomePage";
import HomeCorner, { STREETS_FAILED_LINE } from "./HomeCorner";

// TEST DATA: the records and counts below are made up for this test. They are not real crashes.

const queries: Record<string, unknown> = {};
const asked: { name: string; args: unknown }[] = [];

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    asked.push({ name, args });
    if (queries[name] instanceof Error) throw queries[name];
    return queries[name];
  },
}));

// The real kernel, handed out the way useKernel does: null until it loads, or when it fails.
const kernelState = vi.hoisted(() => ({
  loaded: null as SorryKernel | null,
  shown: null as SorryKernel | null,
}));
vi.mock("../kernel/useKernel", () => ({ useKernel: () => kernelState.shown }));

// Every start of the crash light, counted; the light itself runs as it does on the page. It
// starts in a layout effect, so once the records are drawn the count is final.
const lightRuns = vi.hoisted(() => ({ count: 0 }));
vi.mock("../motion/timeline", async (importOriginal) => {
  const real = await importOriginal<typeof import("../motion/timeline")>();
  return {
    ...real,
    playPileLight: (...args: Parameters<typeof real.playPileLight>) => {
      lightRuns.count += 1;
      return real.playPileLight(...args);
    },
  };
});

// The road file as useGeometry hands it out: the file, "failed", or undefined while it loads.
const geometryState = vi.hoisted(() => ({ shown: undefined as unknown }));
vi.mock("../corner/useGeometry", () => ({ useGeometry: () => geometryState.shown }));

beforeAll(async () => {
  const bytes = await readFile(join(process.cwd(), "convex/kernel/sorry_kernel.wasm"));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  kernelState.loaded = new SorryKernel(instance);
});

const RECORDS = [
  { _id: "r0", x: -20, y: -3, movementKey: "roosevelt-w:LEFT", collisionType: "ANGLE" },
  { _id: "r1", x: -18, y: -3, movementKey: "roosevelt-w:LEFT", collisionType: "ANGLE" },
  { _id: "r2", x: 10, y: 20, movementKey: "halsted-n:STRAIGHT", collisionType: "ANGLE" },
];

function setQueries(live: Record<string, unknown>) {
  queries["corners:pile"] = {
    corner: {
      _id: "c1",
      _creationTime: 0,
      slug: "chi-halsted-roosevelt",
      title: "Test corner",
      city: "Test city",
      sourceKind: "arrows",
      radiusM: 40,
      legs: chicagoFile.legs,
      snapshotSha256: "0".repeat(64),
      windowStart: "2024-01-01",
      windowEnd: "2026-11-30",
      attribution: [CHICAGO_CREDIT, CHICAGO_DISCLAIMER, OSM_CREDIT],
      judgeDoor: true,
    },
    rowsHidden: false,
    records: RECORDS,
  };
  queries["corners:live"] = { recordsTotal: 3, byMovement: {}, ...live };
}

beforeEach(() => {
  asked.length = 0;
  kernelState.shown = kernelState.loaded;
  geometryState.shown = chicagoFile;
  lightRuns.count = 0;
  for (const key of Object.keys(queries)) delete queries[key];
});

describe("HomeCorner", () => {
  it("lights a crash whose second vehicle moved the newest story's way", async () => {
    setQueries({ neighboursPublic: 1, latestMovement: "halsted-n:STRAIGHT" });
    const pile = queries["corners:pile"] as { records: object[] };
    pile.records = [
      ...RECORDS,
      { ...RECORDS[0], _id: "r3", otherMovements: ["halsted-n:STRAIGHT"] },
    ];
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
  });

  it("draws the corner's crashes and the newest public story's arrow, lighting its way", async () => {
    setQueries({ neighboursPublic: 2, latestMovement: "roosevelt-w:LEFT" });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    const arrow = await screen.findByTestId("voice-arrow");
    expect(arrow).toHaveAttribute("data-engine", "story");
    expect(arrow).toHaveAttribute("data-look", "landed");
    expect(arrow).toHaveTextContent("Newest story");
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    expect(lightRuns.count).toBeGreaterThan(0);
    expect(screen.getByTestId("home-corner")).toHaveAccessibleName(
      "Halsted St and Roosevelt Rd. 3 crashes on file within 40 m.",
    );
    expect(screen.queryByText("No stories yet")).toBeNull();
  });

  it("dates its count by the refresh's last insert when no later check was saved", () => {
    setQueries({ neighboursPublic: 0 });
    const pile = queries["corners:pile"] as { corner: Record<string, unknown> };
    // Fixture times: a bake, a good check, then a run that inserted and stopped.
    pile.corner.retrievedAt = "2026-12-16T04:39:52Z";
    pile.corner.refresh = {
      added: 1,
      checkedAt: "2026-12-17T10:37:05Z",
      changedAt: "2026-12-18T10:37:31Z",
    };
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    expect(screen.getByTestId("home-corner")).toHaveAccessibleName(
      "Halsted St and Roosevelt Rd. 3 crashes on file as of Dec 18, 2026, within 40 m.",
    );
  });

  it("with no public story, shows the crashes only and says so", async () => {
    setQueries({ neighboursPublic: 0 });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    expect(await screen.findByText("No stories yet")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-records", "3"),
    );
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    expect(lightRuns.count).toBe(0);
    expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit");
  });

  it("asks for the public counts only, never a room's", () => {
    setQueries({ neighboursPublic: 2, latestMovement: "roosevelt-w:LEFT" });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    const live = asked.filter((a) => a.name === "corners:live");
    expect(live.length).toBeGreaterThan(0);
    for (const call of live) expect(call.args).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("keeps the crashes when the kernel cannot load, and draws no arrow", async () => {
    kernelState.shown = null;
    setQueries({ neighboursPublic: 2, latestMovement: "roosevelt-w:LEFT" });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-records", "3"),
    );
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    expect(lightRuns.count).toBe(0);
    // No arrow, so no crash is lit or dimmed for one.
    expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit");
  });

  it("draws no arrow for a movement it cannot place, and lights nothing for it", async () => {
    setQueries({ neighboursPublic: 1, latestMovement: "no-such-leg:LEFT" });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-records", "3"),
    );
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    expect(lightRuns.count).toBe(0);
    expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit");
  });

  it("says so when the road file does not load, and draws no crash or arrow on an empty square", () => {
    geometryState.shown = "failed";
    setQueries({ neighboursPublic: 2, latestMovement: "roosevelt-w:LEFT" });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    expect(screen.getByText(STREETS_FAILED_LINE)).toBeVisible();
    expect(screen.queryByTestId("record-layer")).toBeNull();
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    expect(screen.queryByText(OSM_CREDIT)).toBeNull();
  });

  it("credits the crash data's source under the corner", () => {
    setQueries({ neighboursPublic: 0 });
    render(<HomeCorner corner="chi-halsted-roosevelt" />);
    expect(screen.getByText(CHICAGO_CREDIT)).toBeVisible();
    expect(screen.getByText(OSM_CREDIT)).toBeVisible();
  });
});

describe("HomePage", () => {
  const LINE =
    "Nearly got hit crossing? Say what happened. Watch it land on the real corner, next to every crash on file.";

  it("says what happens in one line and opens the public campus corner from Tell yours", () => {
    setQueries({ neighboursPublic: 0 });
    render(<HomePage health={{ kind: "ok" }} />);
    expect(screen.getByText(LINE)).toBeVisible();
    expect(screen.getByRole("link", { name: "Tell yours" })).toHaveAttribute(
      "href",
      "/c/ga-chastain-frey",
    );
  });

  const onFile = (...slugs: string[]) => slugs.map((slug) => ({ slug }));

  it("keeps Tell yours on the campus corner when its crash records are on file", () => {
    setQueries({ neighboursPublic: 0 });
    queries["corners:list"] = onFile(
      "chi-halsted-roosevelt",
      "ga-chastain-frey",
      "nyc-atlantic-flatbush",
    );
    render(<HomePage health={{ kind: "ok" }} />);
    expect(screen.getByRole("link", { name: "Tell yours" })).toHaveAttribute(
      "href",
      "/c/ga-chastain-frey",
    );
  });

  // A fresh clone has no Georgia rows: they never enter the repo (data/README.md).
  it("opens the Chicago corner from Tell yours when the campus corner has no crash records", () => {
    setQueries({ neighboursPublic: 0 });
    queries["corners:list"] = onFile("chi-halsted-roosevelt", "nyc-atlantic-flatbush");
    render(<HomePage health={{ kind: "ok" }} />);
    expect(screen.getByRole("link", { name: "Tell yours" })).toHaveAttribute(
      "href",
      "/c/chi-halsted-roosevelt",
    );
  });

  it("keeps the page and Tell yours when the list of corners fails", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    setQueries({ neighboursPublic: 0 });
    queries["corners:list"] = new Error("TEST: the query failed");
    render(<HomePage health={{ kind: "ok" }} />);
    expect(screen.getByText(LINE)).toBeVisible();
    expect(screen.getByRole("link", { name: "Tell yours" })).toHaveAttribute(
      "href",
      "/c/ga-chastain-frey",
    );
    logged.mockRestore();
  });

  it("sends a plain visitor to the judge room from one link only, which says so", () => {
    setQueries({ neighboursPublic: 0 });
    render(<HomePage health={{ kind: "ok" }} />);
    const judge = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("href")?.includes("?judge"));
    expect(judge).toHaveLength(1);
    expect(judge[0]).toHaveAccessibleName("Open the Chicago judge room");
    expect(judge[0]).toHaveAttribute("href", "/c/chi-halsted-roosevelt?judge");
    expect(judge[0]!.closest("p")).toHaveTextContent("Saving there adds 0 to the public count.");
  });

  it("offers no Tell yours without a backend, where the corner page cannot take a story", () => {
    render(<HomePage health={{ kind: "not-configured" }} />);
    expect(screen.getByText(LINE)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Tell yours" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the Chicago judge room" })).toBeNull();
  });

  it("shows the crash data's full notice on the page, once, with the live corner", async () => {
    setQueries({ neighboursPublic: 0 });
    render(<HomePage health={{ kind: "ok" }} />);
    expect(await screen.findByText(CHICAGO_DISCLAIMER)).toBeInTheDocument();
    expect(screen.getAllByText(CHICAGO_DISCLAIMER)).toHaveLength(1);
    expect(screen.getAllByText(CHICAGO_CREDIT)).toHaveLength(1);
  });

  it("loads the live corner only with a backend", async () => {
    setQueries({ neighboursPublic: 0 });
    const view = render(<HomePage health={{ kind: "not-configured" }} />);
    expect(screen.queryByTestId("home-corner")).toBeNull();
    expect(asked).toEqual([]);
    view.unmount();
    render(<HomePage health={{ kind: "ok" }} />);
    expect(await screen.findByTestId("home-corner")).toBeInTheDocument();
  });
});

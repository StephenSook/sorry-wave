import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chicagoFile from "../../data/corners/chi-halsted-roosevelt.json";
import chastainFile from "../../data/corners/ga-chastain-frey.json";
import { CHICAGO_DISCLAIMER, gdotCredit, OSM_CREDIT } from "../../data/attribution";
import { CornerStage, RECORDS_TIMEOUT_MS, type CornerLive, type CornerPile } from "./CornerStage";
import { HIDDEN_ROWS_LINE, MARK_LEGEND } from "./count";

// TEST DATA: the records below are made up for this test. They are not real crashes.

const FILES: Record<string, unknown> = {
  "chi-halsted-roosevelt": chicagoFile,
  "ga-chastain-frey": chastainFile,
};

function pile(slug: string, records: { x: number; y: number }[], rowsHidden = false): CornerPile {
  const georgia = slug.startsWith("ga-");
  return {
    corner: {
      _id: "c1",
      _creationTime: 0,
      slug,
      title: "Test corner",
      city: "Test city",
      sourceKind: georgia ? "dots" : "arrows",
      radiusM: 40,
      legs: [],
      snapshotSha256: "0".repeat(64),
      windowStart: "2024-01-01",
      windowEnd: "2026-11-30",
      attribution: georgia
        ? [gdotCredit("2026-12-16T01:12:30Z"), OSM_CREDIT]
        : ["Crash data: test credit.", CHICAGO_DISCLAIMER, OSM_CREDIT],
      judgeDoor: false,
    },
    rowsHidden,
    records: records.map((r, i) => ({
      _id: `r${i}`,
      date: "2025-01-15",
      x: r.x,
      y: r.y,
      collisionType: "01-Angle",
    })),
  } as unknown as CornerPile;
}

const live = (recordsTotal: number): CornerLive =>
  ({ recordsTotal, neighboursPublic: 0, byMovement: [] }) as unknown as CornerLive;

let arcs = 0;

beforeEach(() => {
  arcs = 0;
  window.history.replaceState(null, "", "/c/test?nointro");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const slug = Object.keys(FILES).find((s) => String(url).includes(s));
      return slug
        ? new Response(JSON.stringify(FILES[slug]), { status: 200 })
        : new Response("missing", { status: 404 });
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        setTransform() {},
        clearRect() {},
        beginPath() {},
        arc() {
          arcs += 1;
        },
        stroke() {},
        fill() {},
      }) as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CornerStage", () => {
  it("gives the desktop drawing more height than the phone layout", () => {
    render(<CornerStage corner="chi-halsted-roosevelt" pile={undefined} live={undefined} />);
    const stage = screen.getByTestId("stage");
    expect(stage).toHaveClass("w-[min(100%,max(16rem,calc(100svh-25rem)))]");
    expect(stage).toHaveClass("lg:w-[min(100%,max(24rem,calc(100svh-22.5rem)))]");
  });

  it("draws the corner's streets from its road file, with their names", async () => {
    render(<CornerStage corner="chi-halsted-roosevelt" pile={undefined} live={undefined} />);
    await waitFor(() => expect(document.querySelectorAll("[data-road]").length).toBeGreaterThan(1));
    expect(document.querySelectorAll("[data-kerb]").length).toBe(
      document.querySelectorAll("[data-road]").length,
    );
    expect(screen.getAllByText("Halsted St").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Roosevelt Rd").length).toBeGreaterThan(0);
  });

  it("gives the stage one text alternative: the place and the count", async () => {
    render(
      <CornerStage
        corner="chi-halsted-roosevelt"
        pile={pile("chi-halsted-roosevelt", [{ x: 1, y: 2 }])}
        live={live(384)}
      />,
    );
    expect(
      screen.getByRole("group", { name: /^Halsted St and Roosevelt Rd\./ }),
    ).toHaveAccessibleName("Halsted St and Roosevelt Rd. 384 crashes on file within 40 m.");
  });

  it("dates the count line and the text alternatives by the later of the bake and the check", async () => {
    const base = pile("chi-halsted-roosevelt", [{ x: 1, y: 2 }])!;
    // Fixture times: a bake, then a later good check by the daily refresh.
    const dated: CornerPile = {
      ...base,
      corner: {
        ...base.corner,
        retrievedAt: "2026-12-16T04:39:52Z",
        refresh: { added: 0, checkedAt: "2026-12-17T10:37:05Z" },
      },
    };
    render(<CornerStage corner="chi-halsted-roosevelt" pile={dated} live={live(384)} />);
    expect(screen.getByTestId("count-line")).toHaveTextContent(
      "384 crashes on file as of Dec 17, 2026, within 40 m, Jan 2024 to Nov 2026.",
    );
    expect(screen.getByTestId("stage")).toHaveAccessibleName(
      "Halsted St and Roosevelt Rd. 384 crashes on file as of Dec 17, 2026, within 40 m.",
    );
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAccessibleName(
        /^1 crash on file as of Dec 17, 2026, drawn as one mark\.$/,
      ),
    );
  });

  it("dates the count by the refresh's last insert when no later check was saved", () => {
    const base = pile("chi-halsted-roosevelt", [{ x: 1, y: 2 }])!;
    const dated: CornerPile = {
      ...base,
      corner: {
        ...base.corner,
        retrievedAt: "2026-12-16T04:39:52Z",
        refresh: {
          added: 1,
          checkedAt: "2026-12-17T10:37:05Z",
          changedAt: "2026-12-18T10:37:31Z",
        },
      },
    };
    render(<CornerStage corner="chi-halsted-roosevelt" pile={dated} live={live(384)} />);
    expect(screen.getByTestId("count-line")).toHaveTextContent("on file as of Dec 18, 2026,");
  });

  it("draws the centre cross dim, keeping the accent colour for a person's story", async () => {
    render(<CornerStage corner="chi-halsted-roosevelt" pile={undefined} live={undefined} />);
    await waitFor(() => expect(document.querySelector("[data-centre]")).not.toBeNull());
    const cross = document.querySelector("[data-centre]")!;
    expect(cross.getAttribute("stroke")).toBe("var(--color-ink-dim)");
  });

  it("shows the count line and every stored credit line", async () => {
    render(
      <CornerStage
        corner="chi-halsted-roosevelt"
        pile={pile("chi-halsted-roosevelt", [{ x: 1, y: 2 }])}
        live={live(1)}
      />,
    );
    expect(screen.getByTestId("count-line")).toHaveTextContent(
      "1 crash on file within 40 m, Jan 2024 to Nov 2026. 0 near-miss reports from people yet.",
    );
    const credits = screen.getByTestId("credits");
    expect(screen.getByTestId("stage")).toContainElement(credits);
    expect(credits).not.toHaveTextContent(CHICAGO_DISCLAIMER);
    expect(screen.getByText(CHICAGO_DISCLAIMER)).toBeVisible();
    expect(credits).toHaveTextContent("Crash data: test credit.");
    expect(credits).toHaveTextContent(OSM_CREDIT);
  });

  it("draws one ring per record once the drawing is ready", async () => {
    render(
      <CornerStage
        corner="chi-halsted-roosevelt"
        pile={pile("chi-halsted-roosevelt", [
          { x: 1, y: 2 },
          { x: -3, y: 4 },
          { x: 5, y: -6 },
        ])}
        live={live(3)}
      />,
    );
    const layer = screen.getByTestId("record-layer");
    expect(layer).toHaveAttribute("data-records", "3");
    expect(layer).toHaveAttribute("data-marks", "dots");
    await waitFor(() => expect(arcs).toBe(3));
  });

  it("shows Georgia records as dots with the shared legend and the GDOT credit", async () => {
    render(
      <CornerStage
        corner="ga-chastain-frey"
        pile={pile("ga-chastain-frey", [{ x: 1, y: 2 }])}
        live={live(1)}
      />,
    );
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-marks", "dots");
    expect(screen.getByText(MARK_LEGEND)).toBeInTheDocument();
    expect(screen.queryByText(/Georgia records/)).toBeNull();
    expect(screen.getByTestId("stage")).toContainElement(screen.getByTestId("credits"));
    expect(screen.getByTestId("credits")).toHaveTextContent(
      "Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate.",
    );
  });

  it("keeps the Georgia credit's date on one line, so a phone never breaks it at a hyphen", () => {
    render(
      <CornerStage
        corner="ga-chastain-frey"
        pile={pile("ga-chastain-frey", [{ x: 1, y: 2 }])}
        live={live(1)}
      />,
    );
    const credits = screen.getByTestId("credits");
    const walker = document.createTreeWalker(credits, NodeFilter.SHOW_TEXT);
    let holder: Element | null | undefined;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.includes("2026-12-16")) holder = node.parentElement;
    }
    expect(holder, "a text node holds the date").toBeDefined();
    expect(
      holder?.closest(".whitespace-nowrap"),
      "the date sits in a no-wrap element",
    ).not.toBeNull();
    expect(holder?.closest(".whitespace-nowrap")?.textContent).toBe("2026-12-16");
  });

  it("with Georgia rows hidden, draws no dots and keeps one plain count line", async () => {
    render(
      <CornerStage
        corner="ga-chastain-frey"
        pile={pile("ga-chastain-frey", [], true)}
        live={live(113)}
      />,
    );
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-records", "0");
    expect(screen.getByTestId("count-line")).toHaveTextContent(
      /^113 crashes on file within 40 m, Jan 2024 to Nov 2026\. 0 near-miss reports from people yet\.$/,
    );
    expect(screen.queryByText(MARK_LEGEND)).toBeNull();
    expect(screen.getByText(HIDDEN_ROWS_LINE)).toBeInTheDocument();
  });

  it("with rows hidden, draws nothing even if the pile carries rows", async () => {
    render(
      <CornerStage
        corner="ga-chastain-frey"
        pile={pile("ga-chastain-frey", [{ x: 1, y: 2 }], true)}
        live={live(1)}
      />,
    );
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-records", "0");
  });

  it("with no backend, still draws the streets, shows no count and credits the map", async () => {
    render(<CornerStage corner="ga-chastain-frey" pile={null} live={undefined} />);
    await waitFor(() => expect(document.querySelectorAll("[data-road]").length).toBeGreaterThan(1));
    expect(screen.getByTestId("count-line")).toBeEmptyDOMElement();
    expect(screen.getByTestId("credits")).toHaveTextContent(OSM_CREDIT);
  });

  it("credits the map while the records are still loading", async () => {
    render(<CornerStage corner="ga-chastain-frey" pile={undefined} live={undefined} />);
    await waitFor(() => expect(screen.getByTestId("credits")).toHaveTextContent(OSM_CREDIT));
  });

  it("says the records did not load when the query errors", async () => {
    render(
      <CornerStage corner="ga-chastain-frey" pile={undefined} live={undefined} recordsFailed />,
    );
    expect(screen.getByText("Records did not load.")).toBeInTheDocument();
  });

  it("says the records did not load when the query never answers", () => {
    vi.useFakeTimers();
    try {
      render(<CornerStage corner="ga-chastain-frey" pile={undefined} live={undefined} />);
      expect(screen.queryByText("Records did not load.")).toBeNull();
      act(() => vi.advanceTimersByTime(RECORDS_TIMEOUT_MS));
      expect(screen.getByText("Records did not load.")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides the mark legend when the road file does not load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gone", { status: 500 })),
    );
    render(
      <CornerStage
        corner="nyc-atlantic-flatbush"
        pile={pile("nyc-atlantic-flatbush", [{ x: 1, y: 2 }])}
        live={live(1)}
      />,
    );
    expect(await screen.findByText(/The street drawing did not load/)).toBeInTheDocument();
    expect(screen.queryByText(MARK_LEGEND)).toBeNull();
  });

  it("says so when the road file has no roads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ...chicagoFile, slug: "nyc-atlantic-flatbush", roads: [] }),
            { status: 200 },
          ),
      ),
    );
    render(<CornerStage corner="nyc-atlantic-flatbush" pile={undefined} live={undefined} />);
    expect(await screen.findByText(/The street drawing did not load/)).toBeInTheDocument();
  });

  it("says so when the road file does not load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("gone", { status: 500 })),
    );
    render(<CornerStage corner="nyc-atlantic-flatbush" pile={undefined} live={undefined} />);
    expect(await screen.findByText(/The street drawing did not load/)).toBeInTheDocument();
  });
});

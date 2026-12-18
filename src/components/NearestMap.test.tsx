import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORNER_CENTRES } from "../../convex/places";
import { distanceLabel, project, unproject } from "../map/projection";
import { MAP } from "../map/usStates";
import NearestMap from "./NearestMap";

type Answer =
  | { kind: "near"; slug: string; title: string; distanceM: number }
  | { kind: "none"; withinM: number };
let answer: Answer | undefined;
const asked: unknown[] = [];
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => {
    asked.push(args);
    return answer;
  },
}));

beforeEach(() => {
  answer = undefined;
  asked.length = 0;
});
afterEach(() => vi.restoreAllMocks());

/** setup.ts gives every element a 100 x 20 box at (0, 0). */
function clickAt(svg: Element, x: number, y: number) {
  fireEvent.click(svg, { clientX: (x / MAP.width) * 100, clientY: (y / MAP.height) * 20 });
}

describe("projection", () => {
  it("puts every corner inside the drawing, and turns a pixel back into the same point", () => {
    for (const centre of Object.values(CORNER_CENTRES)) {
      const p = project(centre);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(MAP.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(MAP.height);
      const back = unproject(p);
      expect(back.latitude).toBeCloseTo(centre.latitude, 9);
      expect(back.longitude).toBeCloseTo(centre.longitude, 9);
    }
  });
});

describe("distanceLabel", () => {
  it("says metres under a kilometre and kilometres above", () => {
    expect(distanceLabel(53.49)).toBe("53 m");
    expect(distanceLabel(1000)).toBe("1.0 km");
    expect(distanceLabel(9_949)).toBe("9.9 km");
    expect(distanceLabel(50_000)).toBe("50 km");
  });
});

describe("NearestMap", () => {
  it("asks nothing until a point is picked", () => {
    render(<NearestMap />);
    expect(asked.filter((a) => a !== undefined)).toEqual([]);
    expect(screen.getByText("Tap the map to find the nearest corner.")).toBeInTheDocument();
  });

  it("asks for the nearest corner to the tapped point, and links to it", () => {
    answer = { kind: "near", slug: "chi-halsted-roosevelt", title: "Halsted", distanceM: 1000 };
    render(<NearestMap />);
    const chicago = project(CORNER_CENTRES["chi-halsted-roosevelt"]);
    clickAt(screen.getByTestId("nearest-map"), chicago.x, chicago.y);
    const q = asked.at(-1) as { latitude: number; longitude: number };
    const expected = unproject({ x: chicago.x, y: chicago.y });
    expect(q.latitude).toBeCloseTo(expected.latitude, 6);
    expect(q.longitude).toBeCloseTo(expected.longitude, 6);
    expect(Object.keys(q).sort()).toEqual(["latitude", "longitude"]);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", expect.stringContaining("chi-halsted-roosevelt"));
    expect(screen.getByText(/1\.0 km away\./)).toBeInTheDocument();
    expect(screen.getByTestId("picked")).toBeInTheDocument();
  });

  it("says so plainly when no corner is near", () => {
    answer = { kind: "none", withinM: 50_000 };
    render(<NearestMap />);
    clickAt(screen.getByTestId("nearest-map"), 200, 200);
    expect(screen.getByText("No corner within 50 km of that point.")).toBeInTheDocument();
  });

  it("moves the pin with the arrow keys and picks with Enter", () => {
    render(<NearestMap />);
    const map = screen.getByRole("group", { name: /Arrow keys move the pin/ });
    fireEvent.keyDown(map, { key: "ArrowRight" });
    fireEvent.keyDown(map, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(map, { key: "Enter" });
    const q = asked.at(-1) as { latitude: number; longitude: number };
    const expected = unproject({
      x: MAP.width / 2 + MAP.scale / 2,
      y: MAP.height / 2 + MAP.scale * 2.5,
    });
    expect(q.latitude).toBeCloseTo(expected.latitude, 6);
    expect(q.longitude).toBeCloseTo(expected.longitude, 6);
  });

  it("keeps the pin on the drawing", () => {
    render(<NearestMap />);
    const map = screen.getByRole("group", { name: /Arrow keys move the pin/ });
    for (let i = 0; i < 200; i++) fireEvent.keyDown(map, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(map, { key: " " });
    const q = asked.at(-1) as { latitude: number; longitude: number };
    expect(q.longitude).toBeCloseTo(MAP.lonMin, 6);
  });

  it("credits the map source", () => {
    render(<NearestMap />);
    expect(screen.getByText("Map: Natural Earth.")).toBeInTheDocument();
  });
});

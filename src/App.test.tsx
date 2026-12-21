import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedApp, UnconfiguredApp } from "./App";

const { useQuery } = vi.hoisted(() => ({ useQuery: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery }));

function at(path: string) {
  window.history.replaceState(null, "", path);
}

describe("home page", () => {
  beforeEach(() => {
    useQuery.mockReset();
  });

  it("shows the project name", () => {
    useQuery.mockReturnValue(undefined);
    render(<ConnectedApp />);
    expect(screen.getByRole("heading", { name: "Sorry Wave" })).toBeInTheDocument();
  });

  it("says what the app does on the first screen", () => {
    useQuery.mockReturnValue(undefined);
    render(<ConnectedApp />);
    expect(screen.getByText(/^Nearly got hit crossing\? Say what happened\./)).toBeVisible();
  });

  it("shows connecting while the health query is loading", () => {
    useQuery.mockReturnValue(undefined);
    render(<ConnectedApp />);
    const status = screen.getByTestId("backend-status");
    expect(status).toHaveAttribute("data-state", "connecting");
    expect(status).toHaveTextContent("Backend: connecting");
  });

  it("shows live when the health query answers", () => {
    useQuery.mockImplementation((ref: never) =>
      getFunctionName(ref) === "health:status" ? { ok: true, lastCheckedAt: null } : undefined,
    );
    render(<ConnectedApp />);
    const status = screen.getByTestId("backend-status");
    expect(status).toHaveAttribute("data-state", "ok");
    expect(status).toHaveTextContent("Backend: live");
  });

  it("says the backend is not configured when there is no Convex URL", () => {
    render(<UnconfiguredApp />);
    expect(screen.getByTestId("backend-status")).toHaveAttribute("data-state", "not-configured");
  });

  it("links to each of the four corners", () => {
    render(<UnconfiguredApp />);
    const corners = screen.getByRole("navigation", { name: "Corners" });
    const links = within(corners).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/c/ga-chastain-frey",
      "/c/ga-frey-skipspann",
      "/c/nyc-atlantic-flatbush",
      "/c/chi-halsted-roosevelt",
    ]);
    expect(links.map((a) => a.textContent)).toEqual([
      "GAChastain Rd x and Frey Rd",
      "GAFrey Rd x and Skip Spann Connector",
      "NYCAtlantic Ave x and Flatbush Ave",
      "CHIHalsted St x and Roosevelt Rd",
    ]);
  });
});

describe("routes", () => {
  it.each([
    ["/", "Sorry Wave"],
    ["/c/ga-chastain-frey", "Chastain Rd x and Frey Rd"],
    ["/c/nyc-atlantic-flatbush", "Atlantic Ave x and Flatbush Ave"],
    ["/c/chi-halsted-roosevelt", "Halsted St x and Roosevelt Rd"],
    ["/c/nyc-atlantic-flatbush/r/room-1", "Atlantic Ave x and Flatbush Ave"],
    ["/c/chi-halsted-roosevelt/stories", "Stories"],
    ["/proof", "Proof"],
    ["/about", "About"],
    ["/privacy", "Privacy"],
    ["/support", "Support"],
    ["/nope", "Page not found"],
    ["/c/not-a-corner", "Page not found"],
    ["/c/not-a-corner/stories", "Page not found"],
  ])("renders exactly one h1 at %s", (path, name) => {
    at(path);
    render(<UnconfiguredApp />);
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe(name);
  });

  // Their heading also shows while they load and when they fail, so it proves neither loaded.
  it.each([
    ["/privacy", "There are no accounts"],
    ["/support", "Issues are public"],
  ])("loads the page itself at %s", async (path, words) => {
    at(path);
    render(<UnconfiguredApp />);
    expect(await screen.findByText(new RegExp(words))).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("has a banner, a main region and a skip link on every page", () => {
    for (const path of [
      "/",
      "/c/ga-chastain-frey",
      "/proof",
      "/about",
      "/privacy",
      "/support",
      "/nope",
    ]) {
      at(path);
      const view = render(<UnconfiguredApp />);
      expect(screen.getByRole("banner")).toBeInTheDocument();
      expect(screen.getByRole("main")).toHaveAttribute("id", "main");
      expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute(
        "href",
        "#main",
      );
      view.unmount();
    }
  });

  it("names the corner in the header on corner pages only", () => {
    at("/c/ga-chastain-frey/stories");
    const corner = render(<UnconfiguredApp />);
    expect(screen.getByTestId("corner-label").textContent).toBe(
      "That corner: Chastain Rd x and Frey Rd",
    );
    corner.unmount();

    for (const path of ["/", "/proof", "/c/not-a-corner"]) {
      at(path);
      const view = render(<UnconfiguredApp />);
      expect(screen.queryByTestId("corner-label")).toBeNull();
      view.unmount();
    }
  });

  it("keeps the room code out of the page", () => {
    at("/c/ga-chastain-frey/r/Ab3_x-9");
    render(<UnconfiguredApp />);
    expect(screen.getByRole("main")).not.toHaveTextContent(/Ab3_x-9|room code/i);
  });

  it("keeps the backend status on the home page only", () => {
    at("/proof");
    render(<UnconfiguredApp />);
    expect(screen.queryByTestId("backend-status")).toBeNull();
  });

  it("gives the about page a judges section", () => {
    at("/about");
    render(<UnconfiguredApp />);
    const judges = document.getElementById("judges");
    expect(judges).not.toBeNull();
    expect(within(judges!).getByRole("heading", { level: 2, name: "For judges" })).toBeVisible();
  });

  it("offers a way back from the 404", () => {
    at("/nope");
    render(<UnconfiguredApp />);
    expect(screen.getByRole("link", { name: "Back to start" })).toHaveAttribute("href", "/");
  });

  it("shows no digits on a placeholder page", () => {
    for (const path of [
      "/",
      "/c/ga-chastain-frey",
      "/c/ga-chastain-frey/r/room-1",
      "/c/ga-chastain-frey/stories",
      "/proof",
      "/about",
    ]) {
      at(path);
      const view = render(<UnconfiguredApp />);
      expect(screen.getByRole("main").textContent, path).not.toMatch(/\d/);
      view.unmount();
    }
  });
});

describe("page title", () => {
  it.each([
    ["/", "Sorry Wave"],
    ["/c/chi-halsted-roosevelt", "Halsted St and Roosevelt Rd | Sorry Wave"],
    ["/c/chi-halsted-roosevelt/stories", "Stories: Halsted St and Roosevelt Rd | Sorry Wave"],
    ["/proof", "Proof | Sorry Wave"],
    ["/about#judges", "About | Sorry Wave"],
    ["/nope", "Page not found | Sorry Wave"],
  ])("is set on a direct load of %s", (path, title) => {
    document.title = "stale";
    at(path);
    render(<UnconfiguredApp />);
    expect(document.title).toBe(title);
  });

  it("follows a link, then the back button", async () => {
    render(<UnconfiguredApp />);
    expect(document.title).toBe("Sorry Wave");
    fireEvent.click(screen.getByRole("link", { name: /Halsted St and Roosevelt Rd/ }));
    expect(document.title).toBe("Halsted St and Roosevelt Rd | Sorry Wave");
    fireEvent.click(screen.getByRole("link", { name: "Proof" }));
    expect(document.title).toBe("Proof | Sorry Wave");
    window.history.back();
    await waitFor(() => expect(document.title).toBe("Halsted St and Roosevelt Rd | Sorry Wave"));
    window.history.back();
    await waitFor(() => expect(document.title).toBe("Sorry Wave"));
  });
});

describe("page title and focus", () => {
  it("has the new title before focus lands on the new page", async () => {
    render(<UnconfiguredApp />);
    // What a screen reader meets when focus moves: the element, and the title at that moment.
    const seen: [string | null, string][] = [];
    const record = (event: FocusEvent) =>
      seen.push([(event.target as HTMLElement).textContent, document.title]);
    document.addEventListener("focusin", record);
    try {
      fireEvent.click(screen.getByRole("link", { name: "Proof" }));
      expect(screen.getByRole("heading", { level: 1, name: "Proof" })).toHaveFocus();
      expect(seen).toEqual([["Proof", "Proof | Sorry Wave"]]);

      fireEvent.click(screen.getByRole("link", { name: "About" }));
      expect(seen[1]).toEqual(["About", "About | Sorry Wave"]);

      window.history.back();
      await waitFor(() => expect(seen).toHaveLength(3));
      expect(seen[2]).toEqual(["About", "Proof | Sorry Wave"]);
      expect(screen.getByRole("link", { name: "About" })).toHaveFocus();
    } finally {
      document.removeEventListener("focusin", record);
    }
  });
});

describe("moving between pages", () => {
  it("follows an in-app link without a page load", () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: "Proof" }));
    expect(window.location.pathname).toBe("/proof");
    const heading = screen.getByRole("heading", { level: 1, name: "Proof" });
    expect(heading).toHaveFocus();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("goes back with the browser's back button", async () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: "About" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("About");
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sorry Wave"),
    );
    expect(window.location.pathname).toBe("/");
  });

  it("returns focus to a page link on the way back", async () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: /Halsted St and Roosevelt Rd/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sorry Wave"),
    );
    // The home page was drawn again, so this is a new element for the same link.
    expect(screen.getByRole("link", { name: /Halsted St and Roosevelt Rd/ })).toHaveFocus();
  });

  it("returns focus to a header link on the way back", async () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: "About" }));
    expect(screen.getByRole("heading", { level: 1, name: "About" })).toHaveFocus();
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sorry Wave"),
    );
    expect(screen.getByRole("link", { name: "About" })).toHaveFocus();
  });

  it("opens a corner from the home page", () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: /Halsted St and Roosevelt Rd/ }));
    expect(window.location.pathname).toBe("/c/chi-halsted-roosevelt");
    expect(screen.getByTestId("corner-label").textContent).toBe(
      "That corner: Halsted St x and Roosevelt Rd",
    );
  });

  it("moves focus to the main region from the skip link", () => {
    render(<UnconfiguredApp />);
    fireEvent.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(screen.getByRole("main")).toHaveFocus();
  });
});

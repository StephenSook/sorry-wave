import { describe, expect, it } from "vitest";
import { matchRoute } from "./match";
import { routeTitle } from "./title";

describe("routeTitle", () => {
  it.each([
    ["/", "Sorry Wave"],
    ["/c/ga-chastain-frey", "Chastain Rd and Frey Rd | Sorry Wave"],
    ["/c/nyc-atlantic-flatbush", "Atlantic Ave and Flatbush Ave | Sorry Wave"],
    ["/c/chi-halsted-roosevelt", "Halsted St and Roosevelt Rd | Sorry Wave"],
    ["/c/chi-halsted-roosevelt/stories", "Stories: Halsted St and Roosevelt Rd | Sorry Wave"],
    ["/c/nyc-atlantic-flatbush/r/room-1", "Room: Atlantic Ave and Flatbush Ave | Sorry Wave"],
    ["/proof", "Proof | Sorry Wave"],
    ["/about", "About | Sorry Wave"],
    ["/privacy", "Privacy | Sorry Wave"],
    ["/support", "Support | Sorry Wave"],
    ["/nope", "Page not found | Sorry Wave"],
    ["/c/not-a-corner", "Page not found | Sorry Wave"],
  ])("names the page at %s", (path, title) => {
    expect(routeTitle(matchRoute(path))).toBe(title);
  });

  it("gives every page of one corner its own title", () => {
    const titles = ["", "/stories", "/r/room-1"].map((rest) =>
      routeTitle(matchRoute(`/c/ga-chastain-frey${rest}`)),
    );
    expect(new Set(titles).size).toBe(titles.length);
  });
});

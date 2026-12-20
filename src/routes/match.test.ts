import { describe, expect, it } from "vitest";
import { CORNER_SLUGS, cornerName, isCornerSlug } from "./corners";
import { matchRoute, paths } from "./match";

describe("corner names", () => {
  it("knows exactly the four corners", () => {
    expect([...CORNER_SLUGS].sort()).toEqual([
      "chi-halsted-roosevelt",
      "ga-chastain-frey",
      "ga-frey-skipspann",
      "nyc-atlantic-flatbush",
    ]);
  });

  it("names each corner by its two streets", () => {
    expect(cornerName("ga-chastain-frey")).toBe("Chastain Rd and Frey Rd");
    expect(cornerName("ga-frey-skipspann")).toBe("Frey Rd and Skip Spann Connector");
    expect(cornerName("nyc-atlantic-flatbush")).toBe("Atlantic Ave and Flatbush Ave");
    expect(cornerName("chi-halsted-roosevelt")).toBe("Halsted St and Roosevelt Rd");
  });

  it("rejects slugs outside the map, including object keys", () => {
    expect(isCornerSlug("ga-chastain-frey")).toBe(true);
    expect(isCornerSlug("not-a-corner")).toBe(false);
    expect(isCornerSlug("constructor")).toBe(false);
    expect(isCornerSlug("__proto__")).toBe(false);
  });
});

describe("matchRoute", () => {
  it("matches the fixed pages", () => {
    expect(matchRoute("/")).toEqual({ name: "home" });
    expect(matchRoute("/proof")).toEqual({ name: "proof" });
    expect(matchRoute("/about")).toEqual({ name: "about" });
    expect(matchRoute("/privacy")).toEqual({ name: "privacy" });
    expect(matchRoute("/support")).toEqual({ name: "support" });
  });

  it("matches a corner, its room and its stories", () => {
    expect(matchRoute("/c/ga-chastain-frey")).toEqual({
      name: "corner",
      corner: "ga-chastain-frey",
    });
    expect(matchRoute("/c/nyc-atlantic-flatbush/r/Ab3_x-9")).toEqual({
      name: "room",
      corner: "nyc-atlantic-flatbush",
      room: "Ab3_x-9",
    });
    expect(matchRoute("/c/chi-halsted-roosevelt/stories")).toEqual({
      name: "stories",
      corner: "chi-halsted-roosevelt",
    });
  });

  it("ignores a trailing slash", () => {
    expect(matchRoute("/proof/")).toEqual({ name: "proof" });
    expect(matchRoute("/c/ga-chastain-frey/")).toEqual({
      name: "corner",
      corner: "ga-chastain-frey",
    });
  });

  it("sends an unknown corner slug to the 404", () => {
    expect(matchRoute("/c/not-a-corner")).toEqual({ name: "not-found" });
    expect(matchRoute("/c/constructor")).toEqual({ name: "not-found" });
    expect(matchRoute("/c/not-a-corner/stories")).toEqual({ name: "not-found" });
  });

  it("sends anything else to the 404", () => {
    for (const path of [
      "/nope",
      "/c",
      "/c/ga-chastain-frey/r",
      "/c/ga-chastain-frey/r/has space",
      "/c/ga-chastain-frey/r/" + "x".repeat(65),
      "/c/ga-chastain-frey/stories/extra",
      "/proof/extra",
      "/about/judges",
      "/privacy/x",
      "/support/x",
      "/c/%E0%A4%A",
    ]) {
      expect(matchRoute(path), path).toEqual({ name: "not-found" });
    }
  });

  it("builds the paths it matches", () => {
    expect(matchRoute(paths.home())).toEqual({ name: "home" });
    expect(matchRoute(paths.corner("ga-chastain-frey")).name).toBe("corner");
    expect(matchRoute(paths.room("ga-chastain-frey", "r1")).name).toBe("room");
    expect(matchRoute(paths.stories("ga-chastain-frey")).name).toBe("stories");
    expect(matchRoute(paths.proof()).name).toBe("proof");
    expect(matchRoute(paths.about()).name).toBe("about");
    expect(matchRoute(paths.privacy()).name).toBe("privacy");
    expect(matchRoute(paths.support()).name).toBe("support");
    expect(paths.judges()).toBe("/about#judges");
  });
});

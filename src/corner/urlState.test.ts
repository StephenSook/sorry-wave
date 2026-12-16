import { describe, expect, it } from "vitest";
import chicago from "../../data/corners/chi-halsted-roosevelt.json";
import newYork from "../../data/corners/nyc-atlantic-flatbush.json";
import { cornerPath, parseMovement, replaceMovement } from "./urlState";

const corner = "chi-halsted-roosevelt";
const path = "/c/chi-halsted-roosevelt";
const key = "roosevelt-w:LEFT";

describe("corner links", () => {
  it.each(["LEFT", "RIGHT", "STRAIGHT", "U_TURN"])("round trips %s", (turn) => {
    const movement = `roosevelt-w:${turn}`;
    const url = new URL(cornerPath(corner, chicago.legs, movement), location.origin);
    expect(url.pathname).toBe(path);
    expect(parseMovement(url.search, chicago.legs)).toBe(movement);
  });

  it("rejects a leg from a different corner in either direction", () => {
    expect(parseMovement("?move=" + key, newYork.legs)).toBeNull();
    expect(cornerPath(corner, chicago.legs, "atlantic-se:LEFT")).toBe(path);
  });

  it.each([
    "",
    "?move=",
    "?move=<script>",
    "?move=%E0%A4%A",
    "?move=roosevelt-w:constructor",
    "?move=roosevelt-w:LEFT:RIGHT",
    "?move=roosevelt-w:STOPPED",
    "?move=roosevelt-w:LEFT&move=halsted-n:RIGHT",
  ])("ignores an absent or malformed movement (%s)", (search) => {
    expect(parseMovement(search, chicago.legs)).toBeNull();
  });

  it("keeps judge as a flag and drops all other input from the share path", () => {
    history.replaceState(null, "", path + "?judge=value&nointro&room=private#words");
    expect(cornerPath(corner, chicago.legs, null)).toBe(path + "?judge");
    expect(cornerPath(corner, chicago.legs, key)).toBe(path + "?judge&move=roosevelt-w%3ALEFT");
  });

  it("replaces only the current entry and keeps the router key and local intro choice", () => {
    history.replaceState({ key: "current" }, "", path + "?nointro&unknown=other");
    const length = history.length;
    replaceMovement(cornerPath(corner, chicago.legs, key));
    expect(parseMovement(location.search, chicago.legs)).toBe(key);
    replaceMovement(cornerPath(corner, chicago.legs, null));
    expect(location.search).toBe("?nointro");
    expect(history.state).toEqual({ key: "current" });
    expect(history.length).toBe(length);
  });
});

import { describe, expect, it } from "vitest";
import { buildStatus } from "./vite.config.ts";

const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const AT = new Date("2026-12-16T07:00:00.000Z");

describe("buildStatus", () => {
  it("names the release commit and the build time", () => {
    expect(JSON.parse(buildStatus(SHA, AT))).toEqual({
      sha: SHA,
      builtAt: "2026-12-16T07:00:00.000Z",
    });
  });

  it("gives a null sha when the build has no release", () => {
    expect(JSON.parse(buildStatus(undefined, AT)).sha).toBeNull();
    expect(JSON.parse(buildStatus("", AT)).sha).toBeNull();
  });

  it("refuses a release that is not a full commit SHA", () => {
    expect(() => buildStatus(SHA.slice(0, 7), AT)).toThrow(/full 40-character commit SHA/);
    expect(() => buildStatus(SHA.toUpperCase(), AT)).toThrow(/full 40-character commit SHA/);
    expect(() => buildStatus(`${SHA}\n`, AT)).toThrow(/full 40-character commit SHA/);
  });

  it("ends with a newline", () => {
    expect(buildStatus(SHA, AT).endsWith("}\n")).toBe(true);
  });
});

// Tests for the credit lines in data/attribution.ts. No Georgia row is read here: only the
// committed manifests, which hold counts, hashes and the retrieval time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gdotCredit } from "./attribution";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("gdotCredit", () => {
  it("is the exact Georgia credit, dated by the UTC day of retrieved_at", () => {
    // 01:12:30 UTC on 16 December is still 15 December in Georgia; the credit uses UTC.
    expect(gdotCredit("2026-12-16T01:12:30Z")).toBe(
      "Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate.",
    );
    expect(gdotCredit("2027-03-01T23:59:59Z")).toBe(
      "Source: Georgia DOT Crash Data Dashboard, downloaded 2027-03-01. Locations are approximate.",
    );
  });

  it("matches what the committed Georgia manifests give", () => {
    for (const slug of ["ga-chastain-frey", "ga-frey-skipspann"]) {
      const file = join(ROOT, "data", "snapshots", slug, "manifest.json");
      const manifest = JSON.parse(readFileSync(file, "utf8")) as { retrieved_at: string };
      expect(gdotCredit(manifest.retrieved_at)).toBe(
        "Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate.",
      );
    }
  });

  it("is quoted in data/README.md exactly as the committed manifest gives it", () => {
    const file = join(ROOT, "data", "snapshots", "ga-chastain-frey", "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as { retrieved_at: string };
    const readme = readFileSync(join(ROOT, "data", "README.md"), "utf8");
    const quoted =
      readme.match(/`(Source: Georgia DOT Crash Data Dashboard, downloaded [^`]*)`/g) ?? [];
    expect(quoted).toEqual([`\`${gdotCredit(manifest.retrieved_at)}\``]);
  });

  it.each([
    "",
    "2026-12-16",
    "2026-12-16T01:12:30+05:00",
    "2026-12-16T01:12:30.000Z",
    "2026-02-30T00:00:00Z",
  ])("refuses %j, which is not a UTC time to the second", (bad) => {
    expect(() => gdotCredit(bad)).toThrow("retrievedAt");
  });
});

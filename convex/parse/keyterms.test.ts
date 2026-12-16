import { describe, expect, it } from "vitest";
import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS, keytermsFor } from "./keyterms";
import type { CornerLexicon } from "./lexicon";

const CHASTAIN_FREY: CornerLexicon = {
  slug: "ga-chastain-frey",
  streets: [
    { id: "chastain", name: "Chastain Rd", variants: ["chastain", "chastaine"] },
    { id: "frey", name: "Frey Rd", variants: ["frey", "frye", "fry"] },
    { id: "barrett", name: "Barrett Lakes Blvd", variants: ["barrett lakes", "barrett"] },
  ],
  legs: [],
};

describe("keytermsFor", () => {
  it("primes the correct spellings, never the misheard ones", () => {
    const terms = keytermsFor(CHASTAIN_FREY);
    expect(terms).toEqual(
      expect.arrayContaining(["Chastain Rd", "Chastain", "Frey Rd", "Frey", "Barrett Lakes"]),
    );
    expect(terms.map((t) => t.toLowerCase())).not.toContain("frye");
    expect(terms.map((t) => t.toLowerCase())).not.toContain("chastaine");
  });

  it("adds landmarks and drops case-insensitive duplicates", () => {
    const terms = keytermsFor(CHASTAIN_FREY, ["KSU", "frey", "Town Point"]);
    expect(terms.filter((t) => t.toLowerCase() === "frey")).toHaveLength(1);
    expect(terms).toContain("KSU");
    expect(terms).toContain("Town Point");
  });

  it("keeps within AssemblyAI's limits", () => {
    const many = Array.from({ length: 300 }, (_, i) => `Landmark ${i}`);
    const long = "A".repeat(80);
    const terms = keytermsFor(CHASTAIN_FREY, [long, ...many, " ", ""]);
    expect(terms.length).toBe(MAX_KEYTERMS);
    expect(terms.every((t) => t.length > 0 && t.length <= MAX_KEYTERM_LENGTH)).toBe(true);
    expect(terms).not.toContain(long);
    expect(terms[0]).toBe("Chastain Rd");
  });
});

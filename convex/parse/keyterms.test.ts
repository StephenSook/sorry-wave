import { describe, expect, it } from "vitest";
import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS, keytermsFor } from "./keyterms";
import { CORNER_LEXICONS } from "./corners";

const CHASTAIN_FREY = CORNER_LEXICONS["ga-chastain-frey"];
const HALSTED_ROOSEVELT = CORNER_LEXICONS["chi-halsted-roosevelt"];

describe("keytermsFor", () => {
  it("primes the correct spellings, never the misheard ones", () => {
    const terms = keytermsFor(CHASTAIN_FREY);
    expect(terms).toEqual(
      expect.arrayContaining(["Chastain Road", "Chastain", "Frey Road", "Frey", "Barrett Lakes"]),
    );
    expect(terms.map((t) => t.toLowerCase())).not.toContain("frye");
    expect(terms.map((t) => t.toLowerCase())).not.toContain("chastaine");
  });

  it("keeps Halsted primed and never primes the misheard Allstate", () => {
    const terms = keytermsFor(HALSTED_ROOSEVELT);
    expect(terms).toEqual(expect.arrayContaining(["Halsted Street", "Halsted", "UIC"]));
    expect(terms.map((t) => t.toLowerCase())).not.toContain("allstate");
  });

  it("keeps Frey Road primed and never primes the misheard Fireway", () => {
    const terms = keytermsFor(CHASTAIN_FREY);
    expect(terms).toContain("Frey Road");
    expect(terms.map((t) => t.toLowerCase())).not.toContain("fireway");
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
    expect(terms[0]).toBe("Chastain Road");
  });
});

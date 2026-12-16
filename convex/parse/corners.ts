// The words people may use at each corner: street names, the spellings the speech model was
// heard to write for them, and nearby landmarks. Street ids are the prefixes of the leg ids
// in data/corners/<slug>.json (kernel/place.test.ts checks both directions), so the parser names
// streets and the geometry kernel alone turns them into legs.

import type { CornerLexicon } from "./lexicon";

export const CORNER_LEXICONS: Readonly<Record<string, CornerLexicon>> = {
  "chi-halsted-roosevelt": {
    slug: "chi-halsted-roosevelt",
    streets: [
      // "allstate": AssemblyAI streaming wrote this for "Halsted" in a stress take.
      { id: "halsted", name: "Halsted St", variants: ["halsted", "halstead", "allstate"] },
      { id: "roosevelt", name: "Roosevelt Rd", variants: ["roosevelt"] },
    ],
    landmarks: ["UIC"],
  },
  "nyc-atlantic-flatbush": {
    slug: "nyc-atlantic-flatbush",
    streets: [
      { id: "atlantic", name: "Atlantic Ave", variants: ["atlantic"] },
      { id: "flatbush", name: "Flatbush Ave", variants: ["flatbush"] },
    ],
    landmarks: ["Barclays Center", "Barclays"],
  },
  "ga-chastain-frey": {
    slug: "ga-chastain-frey",
    streets: [
      { id: "chastain", name: "Chastain Rd", variants: ["chastain", "chastaine", "chasten"] },
      { id: "frey", name: "Frey Rd", variants: ["frey", "frye", "fry", "fireway"] },
      { id: "barrett-lakes", name: "Barrett Lakes Blvd", variants: ["barrett lakes", "barrett"] },
    ],
    landmarks: ["KSU", "Kennesaw State"],
  },
  "ga-frey-skipspann": {
    slug: "ga-frey-skipspann",
    streets: [
      { id: "frey", name: "Frey Rd", variants: ["frey", "frye", "fry", "fireway"] },
      { id: "skip-spann", name: "Skip Spann Connector", variants: ["skip spann", "skip span"] },
    ],
    landmarks: ["KSU", "Kennesaw State"],
  },
};

/** The lexicon for a corner slug, or undefined for a corner we do not have. */
export function cornerLexicon(slug: string): CornerLexicon | undefined {
  return Object.prototype.hasOwnProperty.call(CORNER_LEXICONS, slug)
    ? CORNER_LEXICONS[slug]
    : undefined;
}

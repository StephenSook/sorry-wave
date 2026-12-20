import type { CornerSlug } from "../routes/corners";

/**
 * One sentence per corner that a judge can drop into the typed box. Each names two of the
 * corner's streets and says enough for the drawing to place it without asking which way the
 * car came: at Chicago and New York, where both ends of the street fit the turn, it says
 * which way the car was heading (samples.test.ts parses and places every one).
 */
export const JUDGE_SAMPLES: Readonly<Record<CornerSlug, string>> = {
  "chi-halsted-roosevelt":
    "A car heading east on Roosevelt turning left onto Halsted almost hit me while I was walking.",
  "nyc-atlantic-flatbush":
    "A car heading east on Atlantic turning left onto Flatbush almost hit me while I was walking.",
  "ga-chastain-frey": "A car on Chastain turning left onto Frey almost hit me while I was walking.",
  "ga-frey-skipspann":
    "A car on Frey turning left onto Skip Spann almost hit me while I was walking.",
};

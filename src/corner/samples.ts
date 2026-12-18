import type { CornerSlug } from "../routes/corners";

/**
 * One sentence per corner that a judge can drop into the typed box. Each names two of the
 * corner's streets and lands as a movement (samples.test.ts parses every one).
 */
export const JUDGE_SAMPLES: Readonly<Record<CornerSlug, string>> = {
  "chi-halsted-roosevelt":
    "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.",
  "nyc-atlantic-flatbush":
    "A car on Atlantic turning left onto Flatbush almost hit me while I was walking.",
  "ga-chastain-frey": "A car on Chastain turning left onto Frey almost hit me while I was walking.",
  "ga-frey-skipspann":
    "A car on Frey turning left onto Skip Spann almost hit me while I was walking.",
};

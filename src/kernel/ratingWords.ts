// The plan's standing bars, for visible copy: no rating of a corner, no score, no rank.
// Tests of visible copy use it, and convex/cornerWork.ts drops an agency row that says one.
export const RATING_WORDS =
  /\b(safe|safer|safest|unsafe|danger|dangers|dangerous|risk|risks|risky|score|scores|scored|rank|ranks|ranked|ranking|worst|deadliest|hotspots?)\b/i;

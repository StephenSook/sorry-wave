import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { outcomeOf } from "../components/talk";
import { CORNER_SLUGS } from "../routes/corners";
import { JUDGE_SAMPLES } from "./samples";

describe("JUDGE_SAMPLES", () => {
  it.each(CORNER_SLUGS)("the %s sample lands as a movement at its own corner", (slug) => {
    const sample = JUDGE_SAMPLES[slug];
    expect(sample).toMatch(/\.$/);
    const outcome = outcomeOf(sample, CORNER_LEXICONS[slug]!);
    expect(outcome.kind).toBe("movement");
  });

  it("names two of its own corner's streets in each sample", () => {
    for (const slug of CORNER_SLUGS) {
      const lower = JUDGE_SAMPLES[slug].toLowerCase();
      const named = CORNER_LEXICONS[slug]!.streets.filter((street) =>
        street.variants.some((variant) => lower.includes(variant)),
      );
      expect(named.length, slug).toBe(2);
    }
  });
});

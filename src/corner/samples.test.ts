import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { parseFinal } from "../../convex/parse/grammar";
import { SorryKernel } from "../kernel/api";
import type { PlaceLeg } from "../kernel/place";
import { CORNER_SLUGS } from "../routes/corners";
import { placeWords } from "./arrow";
import { JUDGE_SAMPLES } from "./samples";

let module: WebAssembly.Module;
const legsBySlug = new Map<string, PlaceLeg[]>();

beforeAll(async () => {
  module = await WebAssembly.compile(
    await readFile(join(process.cwd(), "convex/kernel/sorry_kernel.wasm")),
  );
  for (const slug of CORNER_SLUGS) {
    const text = await readFile(join(process.cwd(), `data/corners/${slug}.json`), "utf8");
    legsBySlug.set(slug, (JSON.parse(text) as { legs: PlaceLeg[] }).legs);
  }
});

describe("JUDGE_SAMPLES", () => {
  it.each(CORNER_SLUGS)(
    "the %s sample is a left turn between two of its corner's streets, and the drawing can place it",
    async (slug) => {
      const sample = JUDGE_SAMPLES[slug];
      const lexicon = CORNER_LEXICONS[slug]!;
      const parsed = parseFinal(sample, lexicon);
      expect(parsed.kind, sample).toBe("movement");
      if (parsed.kind !== "movement") return;
      expect(parsed.movement).toBe("LEFT");
      const streets = lexicon.streets.map((street) => street.id);
      expect(streets).toContain(parsed.fromStreet);
      expect(streets).toContain(parsed.toStreet);
      expect(parsed.fromStreet).not.toBe(parsed.toStreet);
      // Placed, or a choice of approach the person then taps: never "no way out".
      const kernel = new SorryKernel(await WebAssembly.instantiate(module, {}));
      const placement = placeWords(kernel, legsBySlug.get(slug) ?? [], parsed);
      expect(["placed", "ambiguous"], sample).toContain(placement.status);
    },
  );
});

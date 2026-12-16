import facts from "../docs/facts.json";
import chicago from "./snapshots/chi-halsted-roosevelt/manifest.json";
import chastain from "./snapshots/ga-chastain-frey/manifest.json";
import frey from "./snapshots/ga-frey-skipspann/manifest.json";
import nyc from "./snapshots/nyc-atlantic-flatbush/manifest.json";

export const manifests = {
  "chi-halsted-roosevelt": chicago,
  "ga-chastain-frey": chastain,
  "ga-frey-skipspann": frey,
  "nyc-atlantic-flatbush": nyc,
};

const hasSpeechFixture = facts.some(
  (f) =>
    f.source === "fixtures/speech/*.json rows count" &&
    f.tag === "MEASURED" &&
    typeof f.value === "number" &&
    f.value > 0,
);

// Only work performed in this read counts as real. Speech test inputs are recorded
// transcripts of generated speech. Neither a dependency nor a build log proves a call.
// "Not built yet" names only parts that are still an empty frame on the site.
export function whatIsReal(cornerCount: number, checkedKernel: boolean) {
  const features = [
    { name: "Crash counts", evidence: cornerCount ? "query" : null },
    { name: "Kernel parity", evidence: checkedKernel ? "query" : null },
    { name: "Generated speech transcripts", evidence: hasSpeechFixture ? "fixture" : null },
    { name: "Neighbors' stories page", evidence: "unbuilt" },
  ];
  const categories = [
    { status: "real", evidence: "query" },
    { status: "replayed", evidence: "fixture" },
    { status: "not built yet", evidence: "unbuilt" },
  ] as const;
  return categories.map(({ status, evidence }) => ({
    status,
    items: features.filter((f) => f.evidence === evidence).map((f) => f.name),
  }));
}

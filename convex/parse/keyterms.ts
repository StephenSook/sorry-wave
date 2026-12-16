// Words to prime AssemblyAI with at one corner (keyterms_prompt), so street
// names come back spelled right. Only correct spellings go in: priming a
// misheard spelling would teach the recogniser the mistake.
import type { CornerLexicon } from "./lexicon";

export const MAX_KEYTERMS = 100;
export const MAX_KEYTERM_LENGTH = 50;

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

const SPOKEN_SUFFIX: Record<string, string> = {
  St: "Street",
  Rd: "Road",
  Ave: "Avenue",
  Blvd: "Boulevard",
  Dr: "Drive",
};

/** "Halsted St" as people say it: "Halsted Street". */
function spokenName(name: string): string {
  return name.replace(/\b(St|Rd|Ave|Blvd|Dr)$/, (s) => SPOKEN_SUFFIX[s] ?? s);
}

/**
 * Street names first (most important), then the corner's landmarks, then any extra terms,
 * deduplicated, within the API limits.
 */
export function keytermsFor(corner: CornerLexicon, extra: string[] = []): string[] {
  const candidates: string[] = [];
  for (const street of corner.streets) {
    candidates.push(spokenName(street.name));
    const canonical = street.variants[0];
    if (canonical) candidates.push(titleCase(canonical));
  }
  candidates.push(...corner.landmarks, ...extra);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const term = raw.trim().replace(/\s+/g, " ");
    if (term.length === 0 || term.length > MAX_KEYTERM_LENGTH) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length === MAX_KEYTERMS) break;
  }
  return out;
}

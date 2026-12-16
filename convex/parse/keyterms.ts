// Words to prime AssemblyAI with at one corner (keyterms_prompt), so street
// names come back spelled right. Only correct spellings go in: priming a
// misheard spelling would teach the recogniser the mistake.
import type { CornerLexicon } from "./lexicon";

export const MAX_KEYTERMS = 100;
export const MAX_KEYTERM_LENGTH = 50;

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Street names first (most important), then landmarks, deduplicated, within the API limits. */
export function keytermsFor(corner: CornerLexicon, landmarks: string[] = []): string[] {
  const candidates: string[] = [];
  for (const street of corner.streets) {
    candidates.push(street.name);
    const canonical = street.variants[0];
    if (canonical) candidates.push(titleCase(canonical));
  }
  candidates.push(...landmarks);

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

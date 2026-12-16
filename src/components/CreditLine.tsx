import type { ReactNode } from "react";

/** A date as the credits write it: "2026-12-16". */
const DAY = /\d{4}-\d{2}-\d{2}/g;

/**
 * One credit line, word for word. Each date in it sits in a no-wrap span, so a narrow phone
 * never breaks it at a hyphen ("2026-12-" on one line, "16" on the next).
 */
export function CreditLine({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(DAY)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <span key={match.index} className="whitespace-nowrap">
        {match[0]}
      </span>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

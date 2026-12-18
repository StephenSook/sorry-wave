import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { CornerSlug } from "../routes/corners";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** The stored rows for one corner. A lazy chunk: src/components/CornerWork.tsx loads it. */
export default function CornerWorkRows({ corner }: { corner: CornerSlug }) {
  const work = useQuery(api.cornerWork.list, { slug: corner });
  if (work === undefined) return null;
  if (!work.rows.length) {
    return (
      <p>
        {work.checkedAt === null
          ? "Not checked yet."
          : `Nothing on official agency pages yet. Checked ${day.format(work.checkedAt)}.`}
      </p>
    );
  }
  return (
    <ul className="space-y-4">
      {work.rows.map(({ title, agency, sentence, url, fetchedAt }) => (
        <li key={url} className="space-y-1">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-4 hover:text-ink"
          >
            {title}
          </a>
          <p>
            <q cite={url}>{sentence}</q>
          </p>
          <p className="text-sm">
            {agency}, {new URL(url).hostname}, read {day.format(fetchedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}

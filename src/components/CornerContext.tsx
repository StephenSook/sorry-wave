import { useState } from "react";
import type { CornerSlug } from "../routes/corners";

const items = [
  {
    text: "KSU has a framework agreement to address traffic operations and pedestrian safety along Frey Road, between Chastain Road and the Skip Spann Connector.",
    source: "KSU Parking and Transportation News, August 2026",
    url: "https://campus.kennesaw.edu/offices-services/parking/parking-information/parking-news.php",
  },
  {
    text: "KSU's October 2025 parking and transportation study evaluated Frey Road from Chastain Road to the Skip Spann Connector, counting turning movements, speeds and pedestrian movements.",
    source: "KSU Parking and Transportation Study, October 2025 (copy on GovTribe)",
    url: "https://govtribe.com/file/government-file/i-ksu-transportation-study-2025-10-1-dot-pdf",
  },
];

export function CornerContext({ corner }: { corner: CornerSlug }) {
  const [open, setOpen] = useState(false);
  if (corner !== "ga-chastain-frey") return null;

  return (
    <section className="max-w-prose short-wide:col-span-full">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="group inline-flex min-h-11 items-center gap-3 text-left font-display text-button leading-snug text-accent uppercase hover:text-ink"
        >
          What KSU and the county already know
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rotate-45 border-r-2 border-b-2 group-aria-expanded:rotate-225"
          />
        </button>
      </h2>
      {open && (
        <div className="mt-2 space-y-4 text-body text-ink-body">
          {items.map(({ text, source, url }) => (
            <div key={url}>
              <p>{text}</p>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-accent underline underline-offset-4 hover:text-ink"
              >
                {source}
              </a>
            </div>
          ))}
          <p>Sorry Wave adds what those studies cannot count: the near misses people tell here.</p>
        </div>
      )}
    </section>
  );
}

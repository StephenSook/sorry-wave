import type { CornerSlug } from "../routes/corners";
import { Disclosure } from "./Disclosure";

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
  if (corner !== "ga-chastain-frey") return null;

  return (
    <Disclosure title="What KSU already knows">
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
    </Disclosure>
  );
}

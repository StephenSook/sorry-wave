import { useEffect, useRef } from "react";
import { animate } from "./motion";
import { motionMode } from "../prefs/motion";
import { matchesKey, type Glyph } from "./glyphs";
import { movementWords } from "./words";

const dot = "https://www.nyc.gov/html/dot/downloads/pdf/";
const islands = dot + "flatbush-and-atlantic-aves-may2017.pdf";
const lanes = dot + "flatbush-ave-bus-priority-mtp-briefing-apr2026.pdf";
const eras = [
  ["Dec 2016", "2016-12", "Rubber island at 4th Ave", islands],
  ["Fall 2017", "2017-10", "Refuge islands and a walk signal head start", islands],
  ["Nov 2026", "2026-11", "Center bus lanes", lanes],
];

export function Eras({ go }: { go: (ms: number) => void }) {
  return (
    <ul className="flex flex-wrap gap-4 border-t border-line p-4 text-sm">
      {eras.map(([date, month, event, url]) => (
        <li key={date} className="flex-1 basis-44">
          <button
            className="font-display text-accent underline"
            onClick={() => go(Date.parse(month + "-01"))}
          >
            {date}
          </button>
          <p>{event}</p>
          <a className="text-ink-dim underline" href={url}>
            NYC DOT{url === islands ? " (before the bus lanes)" : ""}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Neighbours({ count }: { count: number }) {
  const number = useRef<HTMLSpanElement>(null);
  const previous = useRef(count);
  useEffect(() => {
    const el = number.current!;
    const value = { n: previous.current };
    previous.current = count;
    if (count <= value.n || motionMode() === "reduce") {
      el.textContent = String(count);
      return;
    }
    const tween = animate("neighbour.count", value, {
      n: count,
      duration: 0.4,
      onUpdate: () => {
        el.textContent = String(Math.round(value.n));
      },
    });
    return () => {
      tween.kill();
    };
  }, [count]);
  return (
    <span aria-live="polite" aria-atomic="true">
      <span aria-hidden="true" ref={number} />
      <span className="sr-only">{count}</span>{" "}
      {count === 1 ? "near-miss report" : "near-miss reports"}
    </span>
  );
}

export function Records({
  rows,
  selected,
  choose,
  nyc,
}: {
  rows: Glyph[];
  selected?: string;
  choose: (g: Glyph) => void;
  nyc: boolean;
}) {
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">Crash dates, approach and movement</caption>
      <thead className="sticky top-0 bg-panel-head text-ink">
        <tr>
          <th className="p-2">Local date</th>
          <th>Movement</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((g) => (
          <tr key={g.id} className={matchesKey(g, selected) ? "text-accent" : "text-ink-body"}>
            <td className="p-2">
              <button onClick={() => choose(g)} className="min-h-11 text-left underline">
                {new Date(g.occurredAt).toISOString().slice(0, 10)}
              </button>
              {nyc && g.occurredAt < Date.UTC(2026, 10) && (
                <small className="block">before the bus lanes</small>
              )}
            </td>
            <td>
              {movementWords(g.key)}
              {matchesKey(g, selected) && (
                <small className="block">
                  {g.key === selected ? "Match" : "Match: another vehicle in this crash"}
                </small>
              )}
              <small className="block text-ink-dim">
                {g.x} m E, {g.y} m N
              </small>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

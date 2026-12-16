import { useQuery } from "convex/react";
import { lazy, Suspense, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { RoomKind } from "../room/device";
import type { CornerSlug } from "../routes/corners";
import { leaveJudgeRoom } from "../routes/judgeRoom";
import { CornerStage, type StageLight } from "./CornerStage";

// The talk panel, its parser, scrub and speech client load after the corner has drawn.
const LoopPanel = lazy(() => import("./LoopPanel"));

/**
 * A corner page's drawing with the loop on it: the records and counts from Convex, a layer
 * over the drawing for a person's arrow, and the talk panel beside it (LoopPanel).
 */
export function CornerLoop({ corner, kind }: { corner: CornerSlug; kind: RoomKind }) {
  const pile = useQuery(api.corners.pile, { slug: corner });
  const live = useQuery(api.corners.live, { slug: corner });
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [light, setLight] = useState<StageLight | null>(null);
  return (
    <CornerStage
      corner={corner}
      pile={pile}
      live={live}
      overlay={<div ref={setHost} className="pointer-events-none absolute inset-0" />}
      aside={
        <Suspense fallback={null}>
          <LoopPanel corner={corner} kind={kind} pile={pile} host={host} onLight={setLight} />
          {kind === "judge" && (
            <button
              type="button"
              onClick={leaveJudgeRoom}
              className="min-h-11 self-start text-micro text-ink-body underline underline-offset-4 hover:text-ink"
            >
              Leave judge room
            </button>
          )}
        </Suspense>
      }
      light={light}
    />
  );
}

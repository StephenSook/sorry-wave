import { useQuery } from "convex/react";
import { useLayoutEffect, useRef } from "react";
import { api } from "../../convex/_generated/api";
import { usePile } from "../corner/usePile";
import { moveFor, type ArrowEngine } from "../corner/arrow";
import { useLandSignal } from "../corner/useLandSignal";
import type { PlacedMove } from "../kernel/place";
import { useKernel } from "../kernel/useKernel";
import type { CornerSlug } from "../routes/corners";
import { play } from "../sound/cues";
import { CornerStage } from "./CornerStage";
import { Stamp } from "./Stamp";
import { matchLine } from "./matchLine";
import { VoiceArrow } from "./VoiceArrow";

const ARROW_ENGINES: readonly string[] = ["voice", "typed", "tap", "replay"];
const ROOM_TEXT = "font-sans text-[clamp(1.5rem,2.75vw,4rem)] leading-[1.2] font-semibold text-ink";

function LiveWords({ words }: { words: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    play("tick");
    const node = paragraph.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [words]);

  return (
    <p
      ref={paragraph}
      data-testid="room-words"
      className={`${ROOM_TEXT} max-h-[50svh] overflow-y-auto wrap-anywhere`}
    >
      {words.replace(/(^|[.!?]\s+)\p{Ll}/gu, (start) => start.toUpperCase())}
    </p>
  );
}

/**
 * A second screen on a room: the corner with the arrow the room's owner is drawing. The arrow
 * follows each room update; a land lights the pile and shows the stamp, with the public count
 * from the same update. A public room's screen never gets the words (the web sends it none); a
 * judge room's second screen also shows the words, from `corners.judgeWords`. It writes nothing.
 */
export function RoomScreen({ corner, room }: { corner: CornerSlug; room: string }) {
  const pile = usePile(corner);
  const live = useQuery(api.corners.live, { slug: corner, roomId: room });
  const kernel = useKernel();
  const legs = pile?.corner.legs ?? null;
  const roomView = live?.room;
  const judge = useQuery(
    api.corners.judgeWords,
    roomView?.kind === "judge" ? { slug: corner, roomId: room } : "skip",
  );
  const now = roomView?.live ?? null;
  const words = roomView?.kind === "judge" ? (judge?.words ?? "") : "";
  const landed = now?.landed;

  let move: PlacedMove | null = null;
  if (kernel && legs && now?.fromLeg !== undefined && now.movement !== undefined) {
    move = moveFor(kernel, legs, now.fromLeg, now.movement);
  }
  const engine = now && ARROW_ENGINES.includes(now.engine) ? (now.engine as ArrowEngine) : null;
  const movementKey = move && now?.movement ? `${move.fromLeg}:${now.movement}` : null;
  useLandSignal(corner, landed && movementKey ? landed.accountId : null, movementKey);

  const line =
    roomView === null ? "This room is gone." : roomView?.expired ? "This room has ended." : null;

  // What the screen knows of its room, for tests that cannot see an idle room's empty screen.
  const state =
    roomView === undefined
      ? "loading"
      : roomView === null
        ? "gone"
        : roomView.expired
          ? "ended"
          : roomView.kind;

  const aside = (
    <div data-testid="room-screen" data-room={state} className="flex flex-col gap-4">
      {line && <p className={ROOM_TEXT}>{line}</p>}
      {landed && (
        <div role="status" className="flex flex-col items-start gap-4">
          <Stamp kind={landed.stamp} large />
          {landed.stamp === "MATCH" && (
            <p className={ROOM_TEXT}>{matchLine(landed.matchCount, landed.basis)}</p>
          )}
        </div>
      )}
      {now && !landed && words !== "" && <LiveWords words={words} />}
    </div>
  );

  return (
    <CornerStage
      secondScreen
      corner={corner}
      pile={pile}
      live={live ?? undefined}
      overlay={
        move &&
        engine && (
          <VoiceArrow
            moves={[move]}
            look={landed ? "landed" : now && now.progress >= 0.8 ? "solid" : "draft"}
            engine={engine}
          />
        )
      }
      aside={aside}
      light={landed && movementKey ? { id: landed.accountId, movementKey } : null}
    />
  );
}

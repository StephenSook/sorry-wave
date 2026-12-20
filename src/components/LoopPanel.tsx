import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createPortal } from "react-dom";
import { cornerLexicon } from "../../convex/parse/corners";
import {
  parseFinal,
  parsePartial,
  type Maneuver,
  type Movement,
  type PartialParse,
} from "../../convex/parse/grammar";
import { keytermsFor } from "../../convex/parse/keyterms";
import type { Word } from "../../convex/parse/lexicon";
import {
  followPartial,
  legSide,
  legStreet,
  moveFor,
  movesOf,
  placeWords,
  tapSentence,
  wordSegments,
  type ArrowEngine,
  type Segment,
} from "../corner/arrow";
import { countSameMovements, movedThatWay, type MovementRecord } from "../kernel/movements";
import type { SorryKernel } from "../kernel/api";
import { streetOfLeg, type PlaceLeg, type PlacedMove } from "../kernel/place";
import { useKernelLoader } from "../kernel/useKernel";
import { signalTakenBack, useLandSignal } from "../corner/useLandSignal";
import { cornerPath, parseMovement, replaceMovement } from "../corner/urlState";
import { deviceKeyHash, type RoomKind } from "../room/device";
import { refusalCode, useRoomClient, type RoomRef } from "../room/useRoomClient";
import type { CornerSlug } from "../routes/corners";
import { href, subscribe } from "../routes/history";
import { matchRoute, paths } from "../routes/match";
import { hasReplay, loadReplay, play } from "../speech/replay";
import type { Consent } from "./consent";
import { ConsentSheet } from "./ConsentSheet";
import { warmScrub } from "./warmScrub";
import type { CornerPile, StageLight } from "./CornerStage";
import { LegPicker } from "./LegPicker";
import { matchLine } from "./matchLine";
import { Stamp } from "./Stamp";
import { JUDGE_SAMPLES } from "../corner/samples";
import { textOf } from "./talk";
import { TalkControl, type ServerStamp, type TalkHandle } from "./TalkControl";
import { typing } from "./typing";
import { VoiceArrow, type ArrowLook } from "./VoiceArrow";

interface RoomScreen {
  tab: Window;
  roomId: RoomRef["roomId"];
}

function showsRoom({ tab, roomId }: RoomScreen, corner: CornerSlug) {
  try {
    if (tab.closed) return false;
    const url = new URL(tab.location.href, window.location.href);
    const route = matchRoute(url.pathname);
    return (
      url.origin === window.location.origin &&
      route.name === "room" &&
      route.corner === corner &&
      route.room === roomId
    );
  } catch {
    // A tab on another origin no longer lets us read its address.
    return false;
  }
}

/** One account as told: how, the exact words, and the grammar's reading of them. */
interface Told {
  engine: ArrowEngine;
  heard: string;
  movement: Movement;
  typedScreen?: RoomScreen;
  /** What had focus when the telling was given: its step can open later, after a download. */
  focusAt?: Element | null;
}

/**
 * Focuses an open step's first button: a turn, or a street (a suggested one first). The street
 * buttons sit on the drawing, which a phone can have scrolled off the top, so it comes on screen
 * first.
 */
function focusStepButtons(host: HTMLElement, turns: HTMLElement | null, turnStep: boolean) {
  if (turnStep) {
    turns?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    return;
  }
  const box = host.getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight) {
    const reduce = document.documentElement.dataset.motion === "reduce";
    host.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }
  const streets = host.querySelector('[data-testid="leg-picker"]');
  const first =
    streets?.querySelector<HTMLButtonElement>("button[data-suggested]") ??
    streets?.querySelector<HTMLButtonElement>("button");
  first?.focus({ preventScroll: true });
}

type Step =
  | { kind: "idle" }
  | {
      kind: "live";
      engine: "voice" | "replay";
      moves: PlacedMove[];
      look: ArrowLook;
      segments: Map<number, Segment>;
    }
  | {
      kind: "pick";
      told: Told;
      options: PlacedMove[];
      /** The options a model's checked reading of the words keeps, when it rules some out. */
      suggested?: string[];
    }
  | { kind: "tap-leg" }
  | { kind: "tap-turn"; fromLeg: string }
  | {
      kind: "confirm";
      told: Told;
      move: PlacedMove;
      attempt: number;
      error?: string;
      /** The server's turn, when it read the words apart from this page: drawn and saved. */
      turn?: Maneuver;
      /** That reading in words, kept in the status line under any later refusal. */
      stated?: string;
    }
  | { kind: "saving"; told: Told; move: PlacedMove; attempt: number; turn?: Maneuver }
  | {
      kind: "landed";
      engine: ArrowEngine;
      move: PlacedMove;
      movement: Maneuver;
      stamp?: ServerStamp;
      id: string;
      accountId?: Id<"accounts">;
      showClerk?: boolean;
      /** Shared to the corner but held: saved, and it will not show (convex/accounts.ts). */
      held?: boolean;
    };

const TURNS: readonly [Maneuver, string][] = [
  ["LEFT", "Left"],
  ["STRAIGHT", "Straight"],
  ["RIGHT", "Right"],
  ["U_TURN", "U-turn"],
];

const LOOP_LINES = {
  pick: "Which way were they coming? Tap a street.",
  tapLeg: "Tap the street they came along.",
  tapTurn: "Which way did they go?",
  judge: "Judge room. Saving here adds 0 to the public count.",
  noExit: "That turn has no way out at this corner.",
  notReady: "The corner is still loading. Try again in a moment.",
  loading: "The corner is loading. The arrow draws when it is ready.",
  saveFailed: "Could not save. Try again.",
  replayFailed: "The recorded example did not load.",
  screen: "Your arrow appears on the big screen. Your words do not.",
  judgeScreen: "Spoken and drawn words appear on the big screen.",
  screenFailed: "The big screen did not open.",
  takenBack: "Taken back. It no longer counts, and its words are deleted.",
  held: "Saved, but this corner is busy right now, so it will not show.",
  takeBackFailed: "Could not take it back. Try again.",
  outdated: "This page is out of date. Reload it, then tell it again.",
} as const;

/** A turn in words, for the line that states a reading the server gave. */
const TURN_PHRASES: Readonly<Record<Maneuver, string>> = {
  LEFT: "turning left",
  STRAIGHT: "going straight",
  RIGHT: "turning right",
  U_TURN: "making a U-turn",
};

/** The pick prompt when a model's reading of the words points at one street. */
const suggestedLine = (place: string) => `A model suggests ${place}. Tap a street.`;

const REFUSAL_LINES: Readonly<Record<string, string>> = {
  SLOW_DOWN: "Too many in a row. Try again in a few minutes.",
  BUSY: "Busy right now. Try again in a minute.",
  NO_EXIT: LOOP_LINES.noExit,
};

/**
 * Refusals of the reading itself (convex/accounts.ts and the parser). This page drew an arrow,
 * so one means the server reads the words another way than this build does: the same Save
 * would be refused again.
 */
const READING_REFUSALS: ReadonlySet<string> = new Set([
  "PICK_A_LEG",
  "NO_EXIT",
  "BAD_LEG",
  "NO_MOVEMENT",
  "SAY_WHICH_STREET",
]);

/**
 * The server's reading from a READING_CHANGED refusal (convex/accounts.ts): the words now
 * read another turn than this page showed, so nothing was saved. Its approach, when the words
 * give one.
 */
function readingChanged(error: unknown): { fromLeg?: string; movement: Maneuver } | null {
  if (refusalCode(error) !== "READING_CHANGED") return null;
  const data = (error as { data?: { fromLeg?: unknown; movement?: unknown } }).data;
  const turn = TURNS.find(([t]) => t === data?.movement)?.[0];
  if (!turn) return null;
  return typeof data?.fromLeg === "string"
    ? { fromLeg: data.fromLeg, movement: turn }
    : { movement: turn };
}

const TEXT_BUTTON =
  "inline-flex min-h-11 cursor-pointer items-center px-2 font-display text-button text-ink-body uppercase underline-offset-4 hover:text-ink hover:underline";

function CopyLink({ path }: { path: string }) {
  const url = new URL(href(path), window.location.origin).href;
  const [status, setStatus] = useState<"ready" | "copied" | "manual">("ready");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("ready"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }

  if (status === "manual") {
    return (
      <input
        aria-label="Corner link"
        readOnly
        autoFocus
        value={url}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => setStatus("ready")}
        className="min-h-11 w-full min-w-0 border border-line bg-bg px-2 text-body text-ink"
      />
    );
  }
  return (
    <button type="button" className={TEXT_BUTTON} onClick={copy} aria-live="polite">
      {status === "copied" ? "Copied" : "Copy link"}
    </button>
  );
}

/**
 * What the crash records say about one movement: how many went that way, or First here. Only
 * where the records carry movements (Chicago and New York) and are shown. Shared links and the
 * arrow waiting for Save read it here, so both say what the saved story will say.
 */
function recordStamp(pile: CornerPile | undefined, key: string | null): ServerStamp | undefined {
  if (!key || !pile || pile.rowsHidden || pile.corner.sourceKind !== "arrows") return;
  const count = pile.records.filter((r) => movedThatWay(r, key)).length;
  return count > 0 ? { kind: "MATCH", count, basis: "records" } : { kind: "FIRST_HERE" };
}

/** The arrow the current step draws, if any. */
function arrowOf(step: Step): {
  moves: PlacedMove[];
  look: ArrowLook;
  engine: ArrowEngine;
  lit?: Set<Segment>;
} | null {
  switch (step.kind) {
    case "live":
      return {
        moves: step.moves,
        look: step.look,
        engine: step.engine,
        lit: new Set(step.segments.values()),
      };
    case "pick":
      return { moves: step.options, look: "draft", engine: step.told.engine };
    case "confirm":
    case "saving":
      return { moves: [step.move], look: "solid", engine: step.told.engine };
    case "landed":
      return { moves: [step.move], look: "landed", engine: step.engine };
    default:
      return null;
  }
}

export interface LoopPanelProps {
  corner: CornerSlug;
  kind: RoomKind;
  pile: CornerPile | undefined;
  /** The element over the drawing that the arrow and the leg buttons are drawn into. */
  host: HTMLElement | null;
  /** The landed arrow's movement, for the pile to light; null when nothing has landed. */
  onLight: (light: StageLight | null) => void;
  /** A telling began or moved on: it draws on the drawing, so the frame should show it. */
  onTelling?: () => void;
  /** Shows the years view; absent where it cannot be drawn. Offered beside a saved stamp. */
  onYears?: () => void;
}

/**
 * The full loop on a corner page: a person tells what nearly happened (by voice, by typing, or
 * by tapping a leg and a turn), the arrow follows their words, they check the exact words that
 * will be saved, and on Save the arrow lands beside every crash on file that moved the same
 * way. The room is opened on first use with this browser's device key; nothing is saved before
 * the confirm. A recorded example, when one ships, lands without saving anything.
 *
 * Nothing about a telling goes to the room before the save unless the person opened a second
 * screen. Voice shares words only for sessions started with the notice visible. Typed
 * words go with the drawn arrow, never on individual keystrokes.
 *
 * Loaded after the corner draws (CornerLoop), so the parser, the scrub and the speech client
 * stay out of the first download.
 */
export default function LoopPanel({
  corner,
  kind,
  pile,
  host,
  onLight,
  onTelling,
  onYears,
}: LoopPanelProps) {
  const lexicon = cornerLexicon(corner);
  const { kernel, retry } = useKernelLoader();
  const waiting = useRef<Told | null>(null);
  const client = useRoomClient(corner, kind);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  // Each step of a telling draws on the drawing (an arrow, the streets to tap), never on the
  // years view, so each one brings the drawing back. A saved arrow stays on the drawing too:
  // the years view opens only when the person asks.
  useEffect(() => {
    if (step.kind !== "idle") onTelling?.();
  }, [step.kind, onTelling]);
  // The sheet mounts one interruptible render after the step that opens it, so the frame that
  // starts the arrow's motion does not also build the sheet. It still closes at once.
  const sheetStep = useDeferredValue(step);
  const [line, setLine] = useState<string | null>(null);
  const talk = useRef<TalkHandle>(null);
  /** Bumped to start the talk control over, so a taken-back story's words leave the page. */
  const [talkGen, setTalkGen] = useState(0);
  // Each successful take-back, and the words of the control that had focus as it succeeded.
  const [takeBackEnded, setTakeBackEnded] = useState<object | null>(null);
  const refocus = useRef<string | null>(null);
  const removeMine = useMutation(api.accounts.removeMine);
  /**
   * A take-back this page started; it outlives the landing, so a failure is always shown. Done
   * holds the start step it returned the page to: its line shows only until the page moves on.
   */
  const [takeBack, setTakeBack] = useState<
    | { accountId: Id<"accounts">; state: "working" | "failed" }
    | { accountId: Id<"accounts">; state: "done"; at: Step }
    | null
  >(null);
  const stepNow = useRef(step);
  useLayoutEffect(() => {
    stepNow.current = step;
  }, [step]);
  useEffect(() => {
    const words = cornerLexicon(corner);
    return words ? warmScrub(words) : undefined;
  }, [corner]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** The person opened a second screen on this room, from this page. */
  const openingTab = useRef<Window | null>(null);
  const [opened, setScreen] = useState<RoomScreen | null>(null);
  const screen = opened?.roomId === client.room?.roomId ? opened : null;
  /** The voice session now running started with a second screen open: its words are shared. */
  const sharing = useRef<RoomScreen | null>(null);
  const keyterms = useMemo(() => (lexicon ? keytermsFor(lexicon) : []), [lexicon]);
  const legs = pile?.corner.legs ?? null;
  // The corner's streets and words: what the sample needs before its tap can draw. The geometry
  // is not needed up front, since place() loads it again when a first download failed.
  const cornerReady = legs !== null && legs.length > 0 && lexicon !== undefined;
  const ready = kernel !== null && cornerReady;
  const replay = hasReplay(corner);
  // Whether words read as the arrow the person confirmed. Stable while one telling waits on
  // the sheet, so the sheet parses its words once rather than on every render.
  const matchesArrow = useCallback(
    (reading: Movement) => {
      if (step.kind !== "confirm" && step.kind !== "saving") return false;
      if (!kernel || !legs || reading.movement !== step.told.movement.movement) return false;
      // Where both directions fit, keep the person's explicit approach choice.
      const placed = placeWords(kernel, legs, reading, step.move.fromLeg);
      // After the server read another turn, the arrow is its reading, not this page's: the
      // words still have to read as they did here, from the same approach.
      return (
        placed.status === "placed" &&
        placed.move.fromLeg === step.move.fromLeg &&
        (step.turn !== undefined || placed.move.toLeg === step.move.toLeg)
      );
    },
    [kernel, legs, step],
  );

  const { stop: stopRoom, isCurrent } = client;
  const checkTab = useCallback(() => {
    if (!screen || !isCurrent(screen.roomId)) return false;
    if (showsRoom(screen, corner)) return true;
    sharing.current = null;
    stopRoom("CANCELLED");
    setScreen(null);
    return false;
  }, [corner, screen, isCurrent, stopRoom]);

  useEffect(() => {
    if (!screen) return;
    window.addEventListener("focus", checkTab);
    const timer = window.setInterval(checkTab, 1000);
    return () => {
      window.removeEventListener("focus", checkTab);
      window.clearInterval(timer);
    };
  }, [screen, checkTab]);

  useEffect(
    () => () => {
      waiting.current = null;
      stopRoom("CANCELLED");
    },
    [stopRoom],
  );

  const legLabel = (legId: string) =>
    `From the ${legSide(legId)} on ${lexicon ? legStreet(lexicon, legId) : legId}`;

  /** Lands an arrow with no save: a recorded example, counted on this page alone. */
  const landLocal = (told: Told, move: PlacedMove) => {
    const movement = told.movement.movement;
    let stamp: ServerStamp | undefined;
    if (kernel && legs && pile && pile.corner.sourceKind === "arrows") {
      const records = pile.records as MovementRecord[];
      const [count] = countSameMovements(kernel, legs, records, [`${move.fromLeg}:${movement}`]);
      stamp = count > 0 ? { kind: "MATCH", count, basis: "records" } : { kind: "FIRST_HERE" };
    }
    setStep({
      kind: "landed",
      engine: told.engine,
      move,
      movement,
      stamp,
      // A new id each time: the step was live (no light) in between, so the pile lights again.
      id: `replay:${move.fromLeg}:${movement}`,
    });
  };

  const checkStreet = useAction(api.gateway.check);
  /** Counts voice sessions started here, so a check answer from an earlier one marks nothing. */
  const sessions = useRef(0);

  /**
   * Asks the server's model street check (off unless SW_GATEWAY=1) which street a voice
   * telling came along, places the grammar's reading again with that street, and marks the
   * options it keeps. It never picks for the person and never holds up the pick: a failure, a
   * different turn, a street that rules nothing out, or a new voice session in the meantime
   * leaves the options as they were.
   */
  const suggest = async (
    told: Told,
    options: PlacedMove[],
    geometry: SorryKernel,
    cornerLegs: readonly PlaceLeg[],
  ) => {
    const session = sessions.current;
    let result: Awaited<ReturnType<typeof checkStreet>>;
    try {
      result = await checkStreet({ keyHash: await deviceKeyHash(), corner, text: told.heard });
    } catch {
      return;
    }
    if (session !== sessions.current) return;
    if (!result.ok || result.movement !== told.movement.movement) return;
    const narrowed = placeWords(geometry, cornerLegs, {
      ...told.movement,
      fromStreet: result.fromStreet,
    });
    const kept =
      narrowed.status === "placed"
        ? [narrowed.move]
        : narrowed.status === "ambiguous"
          ? narrowed.options
          : [];
    const suggested = options
      .map((o) => o.fromLeg)
      .filter((leg) => kept.some((k) => k.fromLeg === leg));
    if (suggested.length === 0 || suggested.length === options.length) return;
    setStep((now) => (now.kind === "pick" && now.told === told ? { ...now, suggested } : now));
  };

  /** Shows the arrow waiting for Save on the room's big screen, when one is open. */
  const toScreen = (told: Told, move: PlacedMove, movement: Maneuver) => {
    // Never queue a draft behind a room open. It could outlive Don't save.
    if (screen && checkTab())
      client.pusher.push(
        {
          // Only a judge room's big screen shows words; a public room never gets them.
          words: kind === "judge" && told.typedScreen === screen ? told.heard : "",
          engine: told.engine,
          movement,
          fromLeg: move.fromLeg,
          progress: 1,
        },
        checkTab,
      );
  };

  const toConfirm = (told: Told, move: PlacedMove) => {
    if (told.engine === "replay") {
      landLocal(told, move);
      return;
    }
    setStep({ kind: "confirm", told, move, attempt: 0 });
    toScreen(told, move, told.movement.movement);
  };

  const place = async (told: Told) => {
    if (told.engine === "typed") client.stop("CANCELLED");
    waiting.current = told;
    // A first download that failed loads again here: say so, so the words do not sit silent.
    setLine(kernel ? null : LOOP_LINES.loading);
    const geometry = kernel ?? (await retry());
    if (waiting.current !== told) return;
    waiting.current = null;
    if (!geometry || !legs) {
      setLine(LOOP_LINES.notReady);
      return;
    }
    setLine(null);
    const placement = placeWords(geometry, legs, told.movement);
    if (placement.status === "no_exit") {
      setStep({ kind: "idle" });
      setLine(LOOP_LINES.noExit);
    } else if (placement.status === "ambiguous") {
      setStep({ kind: "pick", told, options: placement.options });
      // Spoken words already went to the speech service; typed and tapped tellings never go.
      // A street can only help when the options lie on more than one street.
      const streets = new Set(placement.options.map((o) => streetOfLeg(o.fromLeg)));
      if (told.engine === "voice" && streets.size > 1) {
        void suggest(told, placement.options, geometry, legs);
      }
    } else {
      toConfirm(told, placement.move);
    }
  };

  /** Each new reading of streaming words: the arrow follows, and a shared room hears it. */
  const follow = (engine: "voice" | "replay", partial: PartialParse, words: Word[]) => {
    if (!kernel || !legs) return;
    const target = followPartial(kernel, legs, partial);
    const draft = target.draft ? movesOf(target.draft.placement) : [];
    const committed = target.committed ? movesOf(target.committed.placement) : [];
    const moves = draft.length > 0 ? draft : committed;
    const agree =
      moves.length === 1 &&
      committed.length === 1 &&
      committed[0].fromLeg === moves[0].fromLeg &&
      committed[0].toLeg === moves[0].toLeg;
    const reading =
      partial.committed ?? (partial.draft?.kind === "movement" ? partial.draft : null);
    setStep({
      kind: "live",
      engine,
      moves,
      look: agree ? "solid" : "draft",
      segments: reading ? wordSegments(reading) : new Map(),
    });
    setLine(null);
    if (engine === "voice" && sharing.current === screen && checkTab()) {
      const movement = target.draft?.movement ?? target.committed?.movement;
      client.pusher.push(
        {
          words: kind === "judge" ? textOf(words) : "",
          ...(movement === undefined ? {} : { movement }),
          ...(moves.length === 1 ? { fromLeg: moves[0].fromLeg } : {}),
          progress: agree ? 0.8 : 0.4,
          engine,
        },
        checkTab,
      );
    }
  };

  const onMovement = (
    movement: Movement,
    engine: "voice" | "typed",
    _words: Word[] | undefined,
    heard: string,
  ) =>
    void place({
      engine,
      heard,
      movement,
      typedScreen: engine === "typed" && screen && checkTab() ? screen : undefined,
      focusAt: document.activeElement,
    });

  const onTurn = (fromLeg: string, turn: Maneuver) => {
    if (!kernel || !legs || !lexicon) return;
    const move = moveFor(kernel, legs, fromLeg, turn);
    if (move === null) return;
    const heard = tapSentence(lexicon, move, turn);
    const movement = parseFinal(heard, lexicon);
    if (movement.kind !== "movement") {
      setLine(LOOP_LINES.saveFailed);
      return;
    }
    toConfirm({ engine: "tap", heard, movement }, move);
  };

  const replaceDraft = () => {
    talk.current?.stopVoice();
    client.stop("CANCELLED");
    waiting.current = null;
    if (!kernel) void retry();
    setLine(null);
  };

  const playReplay = async () => {
    if (!lexicon) return;
    const fixture = await loadReplay(corner);
    if (fixture === null) {
      setLine(LOOP_LINES.replayFailed);
      return;
    }
    let last: Word[] = [];
    const done = await play(fixture, (words) => {
      last = words;
      follow("replay", parsePartial(words, lexicon), words);
    });
    if (!done) return;
    const movement = parseFinal(textOf(last), lexicon);
    if (movement.kind === "movement")
      await place({ engine: "replay", heard: textOf(last), movement });
  };

  /** Opens the room page in a new tab, as a second screen for this room. */
  const openScreen = async () => {
    if (openingTab.current && !openingTab.current.closed) {
      openingTab.current.focus();
      return;
    }
    if (screen && checkTab()) {
      screen.tab.focus();
      return;
    }
    // The tab opens inside the click, so the browser allows it; it gets the room's address
    // once the room exists.
    const tab = window.open("", "_blank");
    if (!tab) {
      setLine(LOOP_LINES.screenFailed);
      return;
    }
    openingTab.current = tab;
    setLine(null);
    try {
      tab.opener = null;
      const room = await client.ensure();
      if (tab.closed) return;
      tab.location.href = paths.room(corner, room.roomId);
      setScreen({ tab, roomId: room.roomId });
    } catch {
      tab.close();
      setLine(LOOP_LINES.screenFailed);
    } finally {
      if (openingTab.current === tab) openingTab.current = null;
    }
  };

  const onConfirm = async (kept: string, consent: Consent) => {
    if (step.kind !== "confirm") return;
    const { told, move, attempt, turn } = step;
    if (told.engine === "replay") return;
    talk.current?.stopVoice();
    const pending: Step = { kind: "saving", told, move, attempt, turn };
    const confirmed = turn ?? told.movement.movement;
    setStep(pending);
    setLine(null);
    try {
      // The save carries the arrow the person confirmed: its leg and its turn. The server
      // refuses it if the words now read another turn.
      const result = await client.save({
        text: told.heard,
        words: kept,
        fromLeg: move.fromLeg,
        movement: confirmed,
        engine: told.engine,
        consent: {
          publicCorner: consent.publicCorner,
          storeWords: consent.storeWords,
          trainingDisclosed: consent.trainingDisclosed,
        },
      });
      // The server's reading wins; it differs from ours only if the words were read apart.
      const landed =
        result.fromLeg === move.fromLeg && result.movement === confirmed
          ? move
          : ((kernel && legs && moveFor(kernel, legs, result.fromLeg, result.movement)) ?? move);
      const resultStep: Step = {
        kind: "landed",
        engine: told.engine,
        move: landed,
        movement: result.movement,
        stamp:
          result.stamp === "MATCH"
            ? { kind: "MATCH", count: result.matchCount, basis: result.basis }
            : { kind: "FIRST_HERE" },
        id: result.accountId,
        accountId: result.accountId,
        showClerk: consent.publicCorner && !result.held,
        held: consent.publicCorner && result.held,
      };
      // Only the telling that started this request can receive its result.
      setStep((current) => (current === pending ? resultStep : current));
      // A newer saved story ends an older take-back's state, so its failure and button do not
      // come back once this story's page moves on.
      setTakeBack((current) =>
        current && current.accountId !== result.accountId ? null : current,
      );
    } catch (error) {
      // Only the telling that started this request hears its refusal: not after the page
      // left the corner or the person moved on, so nothing is drawn or sent for an old one.
      if (!mounted.current || (stepNow.current !== pending && stepNow.current !== step)) return;
      const code = refusalCode(error);
      // The server read the words as another turn (this page is from an older build). Nothing
      // was saved: its arrow is drawn here, on the big screen too, and stated in words, and it
      // waits for the person's own Save.
      const changed = readingChanged(error);
      const redrawn =
        changed?.fromLeg && kernel && legs
          ? moveFor(kernel, legs, changed.fromLeg, changed.movement)
          : null;
      if (changed && redrawn) {
        const stated = `Your words now read: ${TURN_PHRASES[changed.movement]} ${legLabel(redrawn.fromLeg).replace(/^From/, "from")}. Check the arrow, then save.`;
        const next: Step = {
          kind: "confirm",
          told,
          move: redrawn,
          turn: changed.movement,
          stated,
          attempt: attempt + 1,
          error: stated,
        };
        setStep((current) => (current === pending ? next : current));
        toScreen(told, redrawn, changed.movement);
        return;
      }
      // A reading this page cannot draw, or one the server refuses outright: Save would only
      // be refused again, so the telling ends and the page asks for a reload.
      if (changed || (code !== null && READING_REFUSALS.has(code))) {
        client.stop("CANCELLED");
        setStep((current) => (current === pending ? { kind: "idle" } : current));
        setLine(LOOP_LINES.outdated);
        return;
      }
      const message = (code !== null ? REFUSAL_LINES[code] : undefined) ?? LOOP_LINES.saveFailed;
      // A reading the server gave earlier stays said beside the new refusal.
      const said = step.stated ? `${message} ${step.stated}` : message;
      setStep((current) =>
        current === pending ? { ...step, attempt: attempt + 1, error: said } : current,
      );
    }
  };

  // The land: marked for the latency probe, and announced for any view that listens. The pile
  // lights in the same frame: onLight runs before the browser paints.
  const landedId = step.kind === "landed" ? step.id : null;
  const landedKey = step.kind === "landed" ? `${step.move.fromLeg}:${step.movement}` : null;
  useLandSignal(corner, landedId, landedKey);

  // Saving closes the sheet that held the Save button, and focus would fall to the page itself
  // (WCAG 2.4.3). Move it to the line that says what landed. Focus elsewhere, such as the mic
  // button, stays where the person put it.
  useEffect(() => {
    if (landedId === null) return;
    const active = document.activeElement;
    if (active === null || active === document.body) talk.current?.focusNotice();
  }, [landedId]);

  // A link lights records without creating an account or signaling a new land.
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  const sharedKey = step.kind === "idle" && legs ? parseMovement(search, legs) : null;
  const sharedStamp = useMemo(() => recordStamp(pile, sharedKey), [pile, sharedKey]);
  // The arrow waiting for Save shows its match at once: the records light and the line says
  // how many. Save only counts it. Nothing goes into the link until it is saved.
  const waitingKey =
    step.kind === "confirm" || step.kind === "saving"
      ? `${step.move.fromLeg}:${step.turn ?? step.told.movement.movement}`
      : null;
  const waitingStamp = useMemo(() => recordStamp(pile, waitingKey), [pile, waitingKey]);
  const previewKey = waitingStamp ? waitingKey : null;
  const lightKey = landedKey ?? previewKey ?? sharedKey;
  const path = cornerPath(corner, legs ?? [], landedKey ?? sharedKey);
  useLayoutEffect(() => {
    if (step.kind !== "idle") replaceMovement(path);
  }, [step.kind, path]);
  useLayoutEffect(() => {
    const waiting = landedId === null && previewKey !== null;
    const id = landedId ?? (waiting ? `waiting:${previewKey}` : lightKey);
    onLight(lightKey && id ? { id, movementKey: lightKey, ...(waiting ? { waiting } : {}) } : null);
  }, [landedId, previewKey, lightKey, onLight]);
  const waitingMatchId = useId();

  // Keep the drawing in view with the match line and the card's heading: the arrow on the lit
  // records is the moment to see. Stacked (the drawing above the card, as on a phone held
  // upright), the drawing's top goes to the top of the screen and Save is a short scroll below.
  // Side by side, the same when the whole card fits on screen with it; otherwise the card's top
  // goes to the top, as before. The sheet calls this again once its words are checked, so the
  // fit is measured on the finished card.
  const revealCard = useCallback(
    (card: HTMLElement) => {
      const drawing = host?.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const stacked =
        drawing !== undefined &&
        drawing.left < box.right &&
        box.left < drawing.right &&
        drawing.bottom <= box.top + 1;
      const fits =
        drawing !== undefined &&
        drawing.top <= box.top &&
        box.bottom - drawing.top + pad <= window.innerHeight;
      if (host && (stacked || fits)) host.scrollIntoView?.({ block: "start" });
      else card.scrollIntoView?.({ block: "start" });
    },
    [host],
  );

  /**
   * Takes back a story this page saved (accounts.removeMine with this browser's room key): it
   * stops counting, its kept words are deleted, and its arrow leaves the room. The page goes
   * back to the start only if that story is still the one on it.
   */
  const takeBackStory = (accountId: Id<"accounts">, keyHash: string) => {
    setTakeBack({ accountId, state: "working" });
    removeMine({ accountId, keyHash }).then(
      () => {
        if (!mounted.current) return;
        // A view that selected this arrow (the years) lets it go, even if the page moved on or
        // this is a retry. A saved arrow lands with its account id as its id.
        signalTakenBack(corner, accountId);
        // The take-back removes or rebuilds controls; focus is put back after the render.
        const had = document.activeElement;
        refocus.current =
          had instanceof HTMLElement && had !== document.body
            ? had.textContent?.trim() || null
            : null;
        setTakeBackEnded({});
        const now = stepNow.current;
        if (now.kind === "landed" && now.accountId === accountId) {
          // The link no longer names the movement, so the page does not read it as shared.
          replaceMovement(cornerPath(corner, legs ?? [], null));
          const start: Step = { kind: "idle" };
          setStep(start);
          setLine(null);
          setTalkGen((n) => n + 1);
          setTakeBack({ accountId, state: "done", at: start });
        } else {
          // The page moved on before the answer came: it is gone from the server, and the page
          // says nothing, since what is on it now is a newer telling.
          setTakeBack(null);
        }
      },
      () => {
        if (mounted.current) setTakeBack({ accountId, state: "failed" });
      },
    );
  };
  /** New words end the "Taken back" line: what it says is about the words that were there. */
  const endTakenBackLine = () =>
    setTakeBack((current) => (current?.state === "done" ? null : current));
  // New words or a new start replace a telling still waiting on the geometry, so the box and
  // the arrow never tell two different stories.
  const dropWaiting = () => {
    waiting.current = null;
    setLine((current) => (current === LOOP_LINES.loading ? null : current));
  };
  // A newer saved story replaces an older take-back's state; until then a failure stays shown.
  const shownTakeBack =
    takeBack && !(step.kind === "landed" && step.accountId && step.accountId !== takeBack.accountId)
      ? takeBack
      : null;
  const takeBackFor =
    shownTakeBack && shownTakeBack.state !== "done"
      ? shownTakeBack.accountId
      : step.kind === "landed" && step.accountId
        ? step.accountId
        : undefined;

  const arrow = arrowOf(step);
  const tappable =
    step.kind === "tap-leg" && kernel && legs
      ? legs
          .filter((leg) => TURNS.some(([turn]) => moveFor(kernel, legs, leg.legId, turn) !== null))
          .map((leg) => leg.legId)
      : [];
  // Each step that opens new buttons takes focus to them once, when they exist, so the keyboard
  // and a screen reader follow the loop: a street, then a turn. The street buttons sit on the
  // drawing, which a phone can have scrolled off the top, so it comes on screen first. A pick is
  // the same step while suggestions arrive for it (its telling stays), so they move nothing.
  // Nothing moves while the person is typing somewhere. Buttons that come late (Tap it before the
  // drawing's geometry loads) take focus only if it is still where it was when the step opened,
  // or on the page itself: a person who moved on, as to the mic button, keeps their place.
  const stepOpened =
    step.kind === "pick"
      ? step.told
      : step.kind === "tap-leg" || step.kind === "tap-turn"
        ? step
        : null;
  const turnStep = step.kind === "tap-turn";
  const shown =
    step.kind === "pick"
      ? legs !== null
      : step.kind === "tap-leg"
        ? tappable.length > 0
        : turnStep && kernel !== null && legs !== null;
  const focusedFor = useRef<object | null>(null);
  const openedFrom = useRef<{ step: object; active: Element | null } | null>(null);
  const turns = useRef<HTMLDivElement>(null);
  // Where focus was when the telling was given, for a pick that opens after a download.
  const toldFrom = step.kind === "pick" ? step.told.focusAt : undefined;
  // It runs after every render: a step can open while the years view hides the drawing, and
  // its buttons can take focus only once the drawing is back.
  useEffect(() => {
    if (!stepOpened || focusedFor.current === stepOpened) return;
    if (openedFrom.current?.step !== stepOpened) {
      openedFrom.current = { step: stepOpened, active: toldFrom ?? document.activeElement };
    }
    if (!shown || !host || host.closest("[hidden]") !== null) return;
    focusedFor.current = stepOpened;
    const active = document.activeElement;
    const movedOn =
      active !== null && active !== document.body && active !== openedFrom.current.active;
    if (movedOn || typing()) return;
    focusStepButtons(host, turns.current, turnStep);
  });

  // A take-back that succeeds removes its button, and may rebuild the telling controls; focus
  // would fall to the page itself (WCAG 2.4.3). It goes back to a telling control with the words
  // of the one the person was on, or to the buttons of the step now open (brought on screen),
  // or to the start of a new telling. Focus that is still somewhere stays.
  const refocusedFor = useRef<object | null>(null);
  useEffect(() => {
    if (takeBackEnded === null || refocusedFor.current === takeBackEnded) return;
    refocusedFor.current = takeBackEnded;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    if (stepOpened && shown && host) focusStepButtons(host, turns.current, turnStep);
    else talk.current?.focusStart(refocus.current);
  }, [takeBackEnded, stepOpened, shown, host, turnStep]);

  const saving = step.kind === "saving";
  const prompt =
    (step.kind === "confirm" ? step.error : undefined) ??
    (ready && line === LOOP_LINES.notReady ? null : line) ??
    (step.kind === "pick"
      ? step.suggested
        ? suggestedLine(
            step.suggested.length === 1
              ? legLabel(step.suggested[0]).replace(/^From/, "from")
              : lexicon
                ? legStreet(lexicon, step.suggested[0])
                : step.suggested[0],
          )
        : LOOP_LINES.pick
      : step.kind === "tap-leg"
        ? kernel
          ? LOOP_LINES.tapLeg
          : LOOP_LINES.notReady
        : step.kind === "tap-turn"
          ? LOOP_LINES.tapTurn
          : null);

  const overlay = (
    <>
      {arrow && (
        <VoiceArrow
          moves={arrow.moves}
          look={arrow.look}
          engine={arrow.engine}
          litSegments={arrow.lit}
        />
      )}
      {step.kind === "pick" && legs && (
        <LegPicker
          legs={legs}
          choices={step.options.map((o) => o.fromLeg)}
          suggested={step.suggested}
          label={legLabel}
          onPick={(legId) => {
            const move = step.options.find((o) => o.fromLeg === legId);
            if (move) toConfirm(step.told, move);
          }}
        />
      )}
      {step.kind === "tap-leg" && legs && (
        <LegPicker
          legs={legs}
          choices={tappable}
          label={legLabel}
          onPick={(fromLeg) => setStep({ kind: "tap-turn", fromLeg })}
        />
      )}
    </>
  );

  const aside = (
    <div
      data-testid="loop"
      data-ready={ready}
      {...(step.kind === "landed" && step.accountId ? { "data-account": step.accountId } : {})}
      className="flex flex-col gap-4"
    >
      {kind === "judge" && <p className="text-micro text-ink-body">{LOOP_LINES.judge}</p>}
      {prompt && (
        <p role="status" className="text-body text-ink">
          {prompt}
        </p>
      )}
      {step.kind === "tap-turn" && kernel && legs && (
        <div
          ref={turns}
          role="group"
          aria-label={LOOP_LINES.tapTurn}
          className="flex flex-wrap gap-2"
        >
          {TURNS.map(([turn, name]) => (
            <button
              key={turn}
              type="button"
              disabled={moveFor(kernel, legs, step.fromLeg, turn) === null}
              onClick={() => onTurn(step.fromLeg, turn)}
              className="inline-flex min-h-11 cursor-pointer items-center border border-accent px-4 font-display text-button text-accent uppercase disabled:cursor-not-allowed disabled:border-line disabled:text-ink-dim"
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {(step.kind === "confirm" || step.kind === "saving") &&
        (sheetStep.kind === "confirm" || sheetStep.kind === "saving") &&
        lexicon && (
          <>
            {/* Not a live region: focus goes to the card, which reads this line with it. */}
            {waitingStamp && (
              <div
                id={waitingMatchId}
                data-testid="waiting-match"
                className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1"
              >
                <Stamp kind={waitingStamp.kind} />{" "}
                {waitingStamp.kind === "MATCH" && (
                  <span className="text-body text-ink-body">
                    {matchLine(waitingStamp.count, waitingStamp.basis)}
                  </span>
                )}
              </div>
            )}
            <ConsentSheet
              key={step.told.heard}
              reveal={revealCard}
              describedBy={waitingStamp ? waitingMatchId : undefined}
              attempt={step.attempt}
              heard={step.told.heard}
              corner={lexicon}
              matchesArrow={matchesArrow}
              kind={kind}
              onConfirm={(kept, consent) => void onConfirm(kept, consent)}
              onCancel={() => {
                client.stop("CANCELLED");
                setStep({ kind: "idle" });
                setLine(null);
              }}
            />
          </>
        )}
      {lexicon && (
        <TalkControl
          key={talkGen}
          ref={talk}
          checking={step.kind === "confirm" || saving}
          // While a take-back is answered, nothing new is typed or said that its reset could wipe.
          disabled={saving || takeBack?.state === "working"}
          corner={lexicon}
          keyterms={keyterms}
          mint={client.mint}
          onMovement={onMovement}
          onPartial={(partial, words) => follow("voice", partial, words)}
          onTyping={() => {
            endTakenBackLine();
            dropWaiting();
          }}
          stampAction={
            onYears && step.kind === "landed" ? (
              <button type="button" onClick={onYears} className={TEXT_BUTTON}>
                See it across the years
              </button>
            ) : undefined
          }
          sample={kind === "judge" ? JUDGE_SAMPLES[corner] : undefined}
          sampleReady={cornerReady}
          onStart={() => {
            endTakenBackLine();
            sessions.current += 1;
            dropWaiting();
            if (!kernel) void retry();
            sharing.current = checkTab() ? screen : null;
          }}
          onStop={client.stop}
          screenNotice={
            screen ? (kind === "judge" ? LOOP_LINES.judgeScreen : LOOP_LINES.screen) : undefined
          }
          screenButton={
            <button
              type="button"
              onClick={openScreen}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 font-display text-button tracking-wider uppercase hover:border-accent hover:text-accent max-sm:px-2 max-sm:text-[0.8125rem] max-sm:tracking-normal ${
                kind === "judge" ? "border-accent text-accent" : "border-line text-ink-body"
              }`}
            >
              <svg
                aria-hidden="true"
                className="size-4"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect x="1.5" y="3" width="17" height="11" rx="1.5" />
                <path d="M10 14v3m-4 0h8" />
              </svg>
              Big screen
            </button>
          }
          stamp={step.kind === "landed" ? step.stamp : sharedStamp}
          segments={step.kind === "live" ? step.segments : undefined}
          actions={
            <>
              <button
                type="button"
                disabled={saving || !legs?.length}
                onClick={() => {
                  replaceDraft();
                  setStep({ kind: "tap-leg" });
                }}
                className={TEXT_BUTTON}
              >
                Tap it
              </button>
              {replay && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    replaceDraft();
                    void playReplay();
                  }}
                  className={TEXT_BUTTON}
                >
                  Play a real account
                </button>
              )}
              <CopyLink key={path} path={path} />
            </>
          }
        />
      )}
      {step.kind === "landed" && step.showClerk && step.accountId && client.room && (
        <ClerkBadge accountId={step.accountId} keyHash={client.room.keyHash} />
      )}
      {step.kind === "landed" && step.held && (
        <p role="status" className="text-body text-ink-body">
          {LOOP_LINES.held}
        </p>
      )}
      {takeBackFor && client.room && (
        <TakeBack
          state={shownTakeBack?.accountId === takeBackFor ? shownTakeBack.state : "ready"}
          onTake={() => takeBackStory(takeBackFor, client.room!.keyHash)}
        />
      )}
      {shownTakeBack?.state === "done" && step === shownTakeBack.at && (
        <p role="status" className="text-body text-ink-body">
          {LOOP_LINES.takenBack}
        </p>
      )}
    </div>
  );

  return (
    <>
      {host && createPortal(overlay, host)}
      {aside}
    </>
  );
}

/** The button that takes back a saved story, and the line when that failed. */
function TakeBack(props: { state: "ready" | "working" | "failed" | "done"; onTake: () => void }) {
  const { state, onTake } = props;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={state === "working"} onClick={onTake} className={TEXT_BUTTON}>
        Take it back
      </button>
      {state === "failed" && (
        <p role="alert" className="text-body text-ink">
          {LOOP_LINES.takeBackFailed}
        </p>
      )}
    </div>
  );
}

function ClerkBadge(props: { accountId: Id<"accounts">; keyHash: string }) {
  const status = useQuery(api.clerkData.status, props);
  if (status === null) return null;
  return (
    <span
      role="status"
      className="self-start rounded-full border border-line px-3 py-1 text-sm text-ink-body"
    >
      Clerk: {status ?? "pending"}
    </span>
  );
}

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getFunctionName } from "convex/server";
import { convexTest } from "convex-test";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { modules } from "../../convex/test.setup";
import { KERNEL_SHA256 } from "../kernel/artifact";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chicagoFile from "../../data/corners/chi-halsted-roosevelt.json";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { parseFinal } from "../../convex/parse/grammar";
import * as cornerFiles from "../corner/cornerFiles";
import { SorryKernel } from "../kernel/api";
import { markLand, PILE_LIT_MARK } from "../motion/probe";
import { playPileLight } from "../motion/timeline";
import { PUSH_EVERY_MS } from "../room/pusher";
import * as replay from "../speech/replay";
import type { StartSpeech } from "../speech/stream";
import { fakeVoice, OK_MINT, turnOf, type FakeVoice } from "../test/speechFakes";
import { ConnectedApp } from "../App";
import { CornerLoop } from "./CornerLoop";
import type { CornerPile } from "./CornerStage";

// TEST DATA: the records and counts below are made up for this test. They are not real crashes.

const handlers: Record<string, ReturnType<typeof vi.fn>> = {};
const queries: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown) => queries[getFunctionName(ref as never)],
  useMutation: (ref: unknown) => handlers[getFunctionName(ref as never)],
  useAction: (ref: unknown) => handlers[getFunctionName(ref as never)],
}));

// The real startSpeech, with the fake microphone and SDK in place of the browser's.
const fakeSpeech = vi.hoisted(() => ({ voice: null as FakeVoice | null }));
vi.mock("../speech/stream", async (importOriginal) => {
  const real = await importOriginal<typeof import("../speech/stream")>();
  return {
    ...real,
    startSpeech: (options: StartSpeech) => {
      const voice = fakeSpeech.voice;
      if (voice === null) throw new Error("test setup: no fake voice");
      return real.startSpeech({
        ...options,
        openMic: voice.openMic,
        loadSdk: async () => voice.sdk,
      });
    },
  };
});

async function testKernel() {
  const bytes = await readFile(join(process.cwd(), "convex/kernel/sorry_kernel.wasm"));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return { kernel: new SorryKernel(instance), kernelHash: KERNEL_SHA256 };
}
// The real pile light, counted, so a test can tell whether a save lit the pile a second time.
vi.mock("../motion/timeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../motion/timeline")>();
  return { ...actual, playPileLight: vi.fn(actual.playPileLight) };
});
vi.mock("../kernel/load", () => ({ loadKernel: vi.fn(testKernel) }));
vi.mock("../../convex/kernel", () => ({ getKernel: testKernel }));
// The years view's 3D code needs WebGL; here a stand-in shows what it was given.
vi.mock("../machine/TimeMachine", () => ({
  default: ({
    land,
    wide,
    fail,
  }: {
    land?: { key: string; id: number };
    wide?: boolean;
    fail: () => void;
  }) => (
    <div>
      <p>Test years</p>
      <p data-testid="years-land">{land ? `${land.key} #${land.id}` : "none"}</p>
      <p data-testid="years-wide">{wide ? "wide" : "frame"}</p>
      <button type="button" onClick={fail}>
        Lose the context
      </button>
    </div>
  ),
}));
vi.mock("../../convex/limits", () => ({
  paused: () => false,
  rateLimiter: { check: async () => ({ ok: true }), limit: async () => ({ ok: true }) },
}));

const LEGS = chicagoFile.legs;
const RECORDS = [
  { _id: "r0", x: -20, y: -3, movementKey: "roosevelt-w:LEFT", collisionType: "ANGLE" },
  { _id: "r1", x: -18, y: -3, movementKey: "roosevelt-w:LEFT", collisionType: "ANGLE" },
  { _id: "r2", x: 10, y: 20, movementKey: "halsted-n:STRAIGHT", collisionType: "ANGLE" },
];

function setQueries(neighboursPublic = 0) {
  queries["corners:pile"] = {
    corner: {
      _id: "c1",
      _creationTime: 0,
      slug: "chi-halsted-roosevelt",
      title: "Test corner",
      city: "Test city",
      sourceKind: "arrows",
      radiusM: 40,
      legs: LEGS,
      snapshotSha256: "0".repeat(64),
      windowStart: "2024-01-01",
      windowEnd: "2026-11-30",
      attribution: ["Crash data: test credit."],
      judgeDoor: true,
    },
    rowsHidden: false,
    records: RECORDS,
  };
  queries["corners:live"] = { recordsTotal: 3, neighboursPublic, byMovement: {} };
}

const SENTENCE = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
let lands: CustomEvent[] = [];
const onLand = (e: Event) => lands.push(e as CustomEvent);

const ADDED = {
  accountId: "acc1",
  fromLeg: "roosevelt-w",
  movement: "LEFT",
  matchCount: 2,
  stamp: "MATCH",
  basis: "records",
  held: false,
};

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/c/chi-halsted-roosevelt?nointro");
  lands = [];
  window.addEventListener("bb:arrow-land", onLand);
  setQueries();
  delete queries["clerkData:status"];
  handlers["rooms:open"] = vi.fn(async () => ({ roomId: "room1", expiresAt: Date.now() + 864e5 }));
  handlers["rooms:pushPartial"] = vi.fn(async () => ({ written: true }));
  handlers["rooms:stop"] = vi.fn(async () => null);
  handlers["accounts:add"] = vi.fn(async () => ADDED);
  handlers["accounts:removeMine"] = vi.fn(async () => ({ removed: true }));
  handlers["speech:mintToken"] = vi.fn();
  handlers["gateway:check"] = vi.fn(async () => ({ ok: false, reason: "OFF" }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(chicagoFile), { status: 200 })),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        setTransform() {},
        clearRect() {},
        beginPath() {},
        arc() {},
        stroke() {},
        fill() {},
      }) as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  window.removeEventListener("bb:arrow-land", onLand);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SCREEN_LINE = "Your arrow appears on the big screen. Your words do not.";
const JUDGE_SCREEN_LINE = "Spoken and drawn words appear on the big screen.";

/** A stand-in for the tab window.open gives the page. */
function stubTab() {
  const tab = {
    closed: false,
    opener: {} as unknown,
    location: { href: "" },
    focus: vi.fn(),
    close: vi.fn(),
  };
  const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  return { tab, open };
}

async function pressTalk() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Tell what happened" }));
  });
  await screen.findByText("Listening");
}

async function typeIt(text: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Type it" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Type what happened" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
}

/** Waits for the consent sheet's words: the scrub runs in slices, so they can come a moment late. */
async function sheetWords() {
  return screen.findByRole("group", { name: "Kept" });
}

/** Waits for the saved story to land. Its match line shows before Save too, so it is no sign. */
async function landed() {
  await waitFor(() =>
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
  );
  return screen.getByText("Same way as 2 on file");
}

async function save(publicCorner: boolean) {
  const sheet = await screen.findByRole("region", { name: "Check your words" });
  await sheetWords();
  if (publicCorner) fireEvent.click(within(sheet).getByRole("checkbox"));
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
  });
}

describe("CornerLoop: typed", () => {
  it.each([
    ["A car turning left almost hit me, sorry, my right", "right"],
    ["A car turning left from Roosevelt from Halsted", "Roosevelt"],
  ])("rejects a changed turn or approach after removing a word from %s", async (text, word) => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(text);
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    await sheetWords();
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove " + word }));
    expect(button).toBeDisabled();
    expect(screen.getByText("These words no longer match the arrow.")).toBeVisible();
    fireEvent.click(button);
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(button).toBeEnabled();
  });

  it.each([
    ["judge", 1],
    ["public", 0],
  ] as const)(
    "in the %s room, the typed box offers the corner's sample %i time(s)",
    async (kind, chips) => {
      render(<CornerLoop corner="chi-halsted-roosevelt" kind={kind} />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      fireEvent.click(screen.getByRole("button", { name: "Type it" }));
      expect(
        screen.queryAllByRole("button", {
          name: "Use the sample: A car on Roosevelt turning left onto Halsted almost hit me while I was walking.",
        }),
      ).toHaveLength(chips);
    },
  );

  it("in the judge room, Try the sample fills the box, draws, and asks the street", async () => {
    const sample =
      "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Try the sample" }));
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toHaveValue(sample);
    const west = await screen.findByRole("button", { name: "From the west on Roosevelt Rd" });
    await waitFor(() =>
      expect(west.closest('[data-testid="leg-picker"]')).toContainElement(
        document.activeElement as HTMLElement,
      ),
    );
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
  });

  it("holds Try the sample until the corner's streets arrive, since its drawing needs them", async () => {
    const pile = queries["corners:pile"];
    queries["corners:pile"] = undefined;
    const view = render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    expect(await screen.findByRole("button", { name: "Try the sample" })).toBeDisabled();
    queries["corners:pile"] = pile;
    view.rerender(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    // The geometry may still be on its way: the tap waits for it.
    expect(screen.getByRole("button", { name: "Try the sample" })).toBeEnabled();
  });

  it("offers Try the sample only in the judge room", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.queryByRole("button", { name: "Try the sample" })).toBeNull();
  });

  it("keeps removed words and public consent across a refused save", async () => {
    handlers["accounts:add"].mockRejectedValueOnce(new ConvexError({ code: "SLOW_DOWN" }));
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    await sheetWords();
    fireEvent.click(screen.getByRole("button", { name: "Remove almost" }));
    await save(true);
    await screen.findByText("Too many in a row. Try again in a few minutes.");
    expect(screen.queryByRole("button", { name: "Remove almost" })).toBeNull();
    expect(screen.getByRole("checkbox")).toBeChecked();
    await save(false);
    await landed();
    const calls = handlers["accounts:add"].mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1][0]).toEqual(calls[0][0]);
    expect(calls[1][0].words).not.toContain("almost");
    expect(calls[1][0].consent.publicCorner).toBe(true);
  });

  it("when the server reads the words as another turn, it draws that arrow and saves it only after a second Save", async () => {
    handlers["accounts:add"].mockRejectedValueOnce(
      new ConvexError({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await screen.findByRole("region", { name: "Check your words" });
    const arrow = () => screen.getByTestId("voice-arrow");
    const leftTo = arrow().getAttribute("data-to-leg");
    await save(false);
    // The new reading is said in words too: the drawing itself is hidden from screen readers.
    expect(
      await screen.findByText(
        "Your words now read: turning right from the west on Roosevelt Rd. Check the arrow, then save.",
      ),
    ).toHaveAttribute("role", "status");
    expect(handlers["accounts:add"].mock.calls[0][0]).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "LEFT",
    });
    // The arrow on the page is now the server's reading, still waiting for the person.
    expect(arrow()).toHaveAttribute("data-look", "solid");
    expect(arrow()).toHaveAttribute("data-from-leg", "roosevelt-w");
    expect(arrow().getAttribute("data-to-leg")).not.toBe(leftTo);
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);
    // Save stays open: the words still check against the page's own reading.
    handlers["accounts:add"].mockResolvedValueOnce({ ...ADDED, movement: "RIGHT" });
    await save(false);
    await waitFor(() => expect(arrow()).toHaveAttribute("data-look", "landed"));
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(2);
    expect(handlers["accounts:add"].mock.calls[1][0]).toMatchObject({
      fromLeg: "roosevelt-w",
      movement: "RIGHT",
    });
  });

  it("a later refusal keeps the server's reading said beside it", async () => {
    handlers["accounts:add"]
      .mockRejectedValueOnce(
        new ConvexError({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" }),
      )
      .mockRejectedValueOnce(new ConvexError({ code: "SLOW_DOWN" }));
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await screen.findByText(/^Your words now read: turning right/);
    await save(false);
    expect(
      await screen.findByText(
        "Too many in a row. Try again in a few minutes. Your words now read: turning right from the west on Roosevelt Rd. Check the arrow, then save.",
      ),
    ).toHaveAttribute("role", "status");
    expect(handlers["accounts:add"].mock.calls[1][0]).toMatchObject({ movement: "RIGHT" });
  });

  it.each([
    [
      "a changed reading the page cannot draw",
      { code: "READING_CHANGED", options: ["roosevelt-e", "roosevelt-w"], movement: "RIGHT" },
    ],
    [
      "an approach the server's reading does not allow",
      { code: "PICK_A_LEG", options: ["roosevelt-e"] },
    ],
    ["a turn the server finds no way out for", { code: "NO_EXIT" }],
    ["an approach the corner no longer has", { code: "BAD_LEG" }],
    ["words the server reads no turn in", { code: "NO_MOVEMENT" }],
    ["words the server reads no street in", { code: "SAY_WHICH_STREET" }],
  ])(
    "ends the telling and asks for a reload on %s, instead of a Save that is refused again",
    async (_, data) => {
      handlers["accounts:add"].mockRejectedValueOnce(new ConvexError(data));
      render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      await typeIt(SENTENCE);
      fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
      await save(false);
      expect(
        await screen.findByText("This page is out of date. Reload it, then tell it again."),
      ).toBeVisible();
      expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull();
      expect(screen.queryByTestId("voice-arrow")).toBeNull();
      expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);
    },
  );

  it("takes back the story I just saved, with this browser's room key", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(true);
    await landed();
    expect(screen.getByTestId("loop")).toHaveAttribute("data-account", "acc1");

    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(
      await screen.findByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeVisible();
    const [args] = handlers["accounts:removeMine"].mock.calls[0];
    expect(args.accountId).toBe("acc1");
    expect(args.keyHash).toBe(handlers["accounts:add"].mock.calls[0][0].keyHash);
    expect(screen.queryByText("Same way as 2 on file")).toBeNull();
    expect(screen.getByTestId("loop")).not.toHaveAttribute("data-account");
    expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull();
    // The words leave the page too, not only the server.
    expect(screen.queryByDisplayValue(SENTENCE)).toBeNull();
  });

  it("after a take-back, focus stays on the control the person moved to while it was answered", async () => {
    let done!: () => void;
    handlers["accounts:removeMine"].mockImplementationOnce(
      () =>
        new Promise<null>((resolve) => {
          done = () => resolve(null);
        }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    // The take-back resets the telling controls, which rebuilds the Big screen button.
    screen.getByRole("button", { name: "Big screen" }).focus();
    await act(async () => done());
    await screen.findByText("Taken back. It no longer counts, and its words are deleted.");
    expect(screen.getByRole("button", { name: "Big screen" })).toHaveFocus();
  });

  it("after a retried take-back succeeds on a newer telling, focus goes to that telling's buttons", async () => {
    handlers["accounts:removeMine"].mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not take it back. Try again.",
    );
    // The retry goes from the keyboard; its button leaves when it succeeds.
    const retry = screen.getByRole("button", { name: "Take it back" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(handlers["accounts:removeMine"]).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull());
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByTestId("leg-picker")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("a take-back retried after the page moved on still lets the years view go", async () => {
    handlers["accounts:removeMine"].mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    const takenBack: unknown[] = [];
    const onTakenBack = (e: Event) => takenBack.push((e as CustomEvent).detail);
    window.addEventListener("bb:arrow-taken-back", onTakenBack);
    try {
      fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
      fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not take it back. Try again.",
      );
      // The retry starts from the new telling's step, not from the landed one.
      fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
      await waitFor(() => expect(handlers["accounts:removeMine"]).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(takenBack).toEqual([
          { slug: "chi-halsted-roosevelt", id: (lands[0]!.detail as { id: string }).id },
        ]),
      );
    } finally {
      window.removeEventListener("bb:arrow-taken-back", onTakenBack);
    }
  });

  it("still shows a failed take-back after a new telling starts", async () => {
    let fail!: (error: Error) => void;
    handlers["accounts:removeMine"].mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();

    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(screen.getByRole("button", { name: "Take it back" })).toBeDisabled();
    // Tapping a new arrow stays open while the take-back is answered.
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    await screen.findByRole("button", { name: "From the west on Roosevelt Rd" });
    await act(async () => fail(new Error("offline")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not take it back. Try again.",
    );
    expect(screen.getByRole("button", { name: "Take it back" })).toBeEnabled();
  });

  it("leaves a new telling and the link alone when an older take-back finishes late", async () => {
    let finish!: (value: { removed: boolean }) => void;
    handlers["accounts:removeMine"].mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();

    const takenBack: unknown[] = [];
    const onTakenBack = (e: Event) => takenBack.push((e as CustomEvent).detail);
    window.addEventListener("bb:arrow-taken-back", onTakenBack);
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    await screen.findByRole("button", { name: "From the west on Roosevelt Rd" });
    const link = window.location.href;
    await act(async () => finish({ removed: true }));
    window.removeEventListener("bb:arrow-taken-back", onTakenBack);
    // The page moved on, but a view that selected the removed arrow still lets it go.
    expect(takenBack).toEqual([
      { slug: "chi-halsted-roosevelt", id: (lands[0]!.detail as { id: string }).id },
    ]);
    expect(screen.getByRole("button", { name: "From the west on Roosevelt Rd" })).toBeVisible();
    expect(
      screen.queryByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeNull();
    expect(window.location.href).toBe(link);
    expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull();
    // Back at the start later, the page still does not claim words it shows were deleted.
    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    const sheet = await screen.findByRole("region", { name: "Check your words" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Don't save" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull(),
    );
    expect(
      screen.queryByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeNull();
  });

  it("locks the typing box while a take-back is answered, so its reset wipes no new words", async () => {
    let finish!: (value: { removed: boolean }) => void;
    handlers["accounts:removeMine"].mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeDisabled();
    await act(async () => finish({ removed: true }));
    expect(
      await screen.findByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeVisible();
  });

  it("ends the taken-back line when new words are typed", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await screen.findByText("Taken back. It no longer counts, and its words are deleted.");
    fireEvent.click(await screen.findByRole("button", { name: "Type it" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Type what happened" }), {
      target: { value: "it was scary" },
    });
    expect(
      screen.queryByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeNull();
  });

  it("does not bring back an older failed take-back after a newer story saves", async () => {
    handlers["accounts:removeMine"].mockRejectedValueOnce(new Error("offline"));
    handlers["accounts:add"]
      .mockResolvedValueOnce(ADDED)
      .mockResolvedValueOnce({ ...ADDED, accountId: "acc2" });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-account", "acc2"));
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull();
  });

  it("drops the taken-back line once the page moves on", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await screen.findByText("Taken back. It no longer counts, and its words are deleted.");

    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    const sheet = await screen.findByRole("region", { name: "Check your words" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Don't save" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull(),
    );
    expect(
      screen.queryByText("Taken back. It no longer counts, and its words are deleted."),
    ).toBeNull();
  });

  it("keeps the story and says so when taking it back fails", async () => {
    handlers["accounts:removeMine"].mockRejectedValueOnce(new Error("offline"));
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();

    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not take it back. Try again.",
    );
    expect(screen.getByText("Same way as 2 on file")).toBeVisible();
    expect(screen.getByRole("button", { name: "Take it back" })).toBeEnabled();
  });

  it("shows the clerk's progress on my public landing", async () => {
    const loop = () => <CornerLoop corner="chi-halsted-roosevelt" kind="public" />;
    const view = render(loop());
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(true);
    expect(await screen.findByText("Clerk: pending")).toBeVisible();
    for (const status of ["scrubbed", "published"]) {
      queries["clerkData:status"] = status;
      view.rerender(loop());
      expect(screen.getByText("Clerk: " + status)).toBeVisible();
    }
  });

  it("says a public save that was held will not show, and shows no clerk", async () => {
    handlers["accounts:add"]!.mockResolvedValue({ ...ADDED, held: true });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(true);
    expect(
      await screen.findByText("Saved, but this corner is busy right now, so it will not show."),
    ).toBeVisible();
    expect(screen.queryByText(/^Clerk:/)).toBeNull();
  });

  it("locks every way in until the pending save lands", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    handlers["accounts:add"].mockImplementationOnce(async () => {
      await pending;
      return ADDED;
    });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    for (const name of ["Tap it", "Tell what happened", "Save"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    const box = screen.getByLabelText("Type what happened");
    expect(box).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Draw it" })).toBeNull();
    expect(box).toBeDisabled();
    fireEvent.submit(box.closest("form")!);
    expect(screen.getByRole("region", { name: "Check your words" })).toBeVisible();
    await act(async () => finish());
    await landed();
    expect(screen.queryByText(/^Clerk:/)).toBeNull();
    expect(box).toBeEnabled();
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);
  });

  it("shows the match the moment the arrow lands, above Check your words, and Save only counts it", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    const sheet = await screen.findByRole("region", { name: "Check your words" });

    // Before Save: the records that went the same way light, and the line says how many.
    const line = await screen.findByText("Same way as 2 on file");
    expect(line).toBeVisible();
    expect(within(line.closest("[data-testid=waiting-match]")!).getByText("Match")).toBeVisible();
    // Focus goes to the card, so the card carries the line: read once, with the card.
    expect(sheet).toHaveAccessibleDescription("Match Same way as 2 on file");
    expect(line.closest("[role=status]")).toBeNull();
    expect(line.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    // Nothing is saved, no land is signaled and the link names no movement yet.
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
    expect(lands).toEqual([]);
    expect(window.location.search).not.toContain("move=");

    // Don't save takes it all away again.
    fireEvent.click(within(sheet).getByRole("button", { name: "Don't save" }));
    expect(screen.queryByText("Same way as 2 on file")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit"));
    expect(window.location.search).not.toContain("move=");

    // Save counts it: the same line stays, now for the saved story, once.
    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
    );
    expect(screen.getAllByText("Same way as 2 on file")).toHaveLength(1);
    expect(lands).toHaveLength(1);
  });

  it("keeps the records lit through Save without lighting them twice, and marks the land lit", async () => {
    const runs = () => vi.mocked(playPileLight).mock.calls.length;
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    const lit = runs();
    expect(lit).toBeGreaterThan(0);
    await save(false);
    await landed();
    // The land gets its lit mark (markLand cleared the one before), for the probe and the cue.
    // Waiting for it also gives a second light the frames it would need to start.
    await waitFor(() =>
      expect(performance.getEntriesByName(PILE_LIT_MARK, "mark")).toHaveLength(1),
    );
    // The same records stay lit: no second light, so no flash of the dimmed marks.
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2");
    expect(runs()).toBe(lit);
  });

  it("never marks an earlier land lit with the arrow waiting for Save", async () => {
    // A land that lit nothing, as at a corner whose records carry no movement.
    markLand();
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(performance.getEntriesByName(PILE_LIT_MARK, "mark")).toHaveLength(0);
  });

  it("shows no match before Save at a corner with no turn data", async () => {
    setQueries();
    (queries["corners:pile"] as { corner: { sourceKind: string } }).corner.sourceKind = "dots";
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await screen.findByRole("region", { name: "Check your words" });
    await sheetWords();
    expect(screen.queryByText(/Same way as/)).toBeNull();
    expect(screen.queryByText("First here")).toBeNull();
  });

  it("asks which approach, saves only after the confirm, then lands and lights the pile", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);

    // Two approaches fit the words; the drawing asks which.
    const west = await screen.findByRole("button", { name: "From the west on Roosevelt Rd" });
    expect(screen.getByRole("button", { name: "From the east on Roosevelt Rd" })).toBeVisible();
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-arrows", "2");
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
    fireEvent.click(west);

    // Nothing is saved until Save.
    await screen.findByRole("region", { name: "Check your words" });
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "solid");
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
    await save(true);

    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    const [args] = handlers["accounts:add"].mock.calls[0];
    expect(args).toMatchObject({
      roomId: "room1",
      text: SENTENCE,
      engine: "typed",
      consent: { publicCorner: true, storeWords: true, trainingDisclosed: false },
    });
    expect(args.consent).not.toHaveProperty("version");
    expect(args.keyHash).toMatch(/^[0-9a-f]{64}$/);
    // The save carries the approach the person picked, not whatever the room holds.
    expect(args).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT" });

    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
    );
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-engine", "typed");
    expect(screen.getByText("Same way as 2 on file")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    expect(lands.map((e) => e.detail)).toEqual([
      { slug: "chi-halsted-roosevelt", movementKey: "roosevelt-w:LEFT", id: expect.any(String) },
    ]);
  });

  it.each(["public", "judge"] as const)(
    "clears a shared typed arrow in a %s room while the replacement needs an approach",
    async (kind) => {
      const db = await roomDatabase();
      const slug = "chi-halsted-roosevelt";
      stubTab();
      render(<CornerLoop corner={slug} kind={kind} />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
      await screen.findByText(kind === "judge" ? JUDGE_SCREEN_LINE : SCREEN_LINE);
      const roomId = await db.run(async (ctx) => (await ctx.db.query("rooms").unique())!._id);
      // The room row itself: a public room is never sent the words, a judge room is.
      const live = async () =>
        (await db.run(async (ctx) => await ctx.db.get("rooms", roomId)))?.live;
      await typeIt(SENTENCE);
      const box = screen.getByRole("textbox");
      const form = box.closest("form")!;
      fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
      await waitFor(async () =>
        expect(await live()).toMatchObject({
          movement: "LEFT",
          words: kind === "judge" ? SENTENCE : "",
        }),
      );

      fireEvent.change(box, { target: { value: "A car turning right from Roosevelt" } });
      fireEvent.submit(form);
      await screen.findByText("Which way were they coming? Tap a street.");
      await waitFor(async () =>
        expect(await live()).toMatchObject({ ended: "CANCELLED", words: "" }),
      );
      expect(await live()).not.toHaveProperty("fromLeg");
    },
  );

  it("clears the shared typed arrow and any waiting change on Don't save", async () => {
    const db = await roomDatabase();
    stubTab();
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(SCREEN_LINE);
    const roomId = await db.run(async (ctx) => (await ctx.db.query("rooms").unique())!._id);
    // The room row itself: a public room is never sent the words.
    const live = async () => (await db.run(async (ctx) => await ctx.db.get("rooms", roomId)))?.live;
    await typeIt(SENTENCE);
    const box = screen.getByRole("textbox");
    expect(box.previousElementSibling).toHaveTextContent(SCREEN_LINE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(async () =>
      expect(await live()).toMatchObject({
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        words: "",
      }),
    );
    expect(box).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Draw it" })).toBeNull();
    const decline = screen.getByRole("button", { name: "Don't save" });
    decline.focus();
    fireEvent.click(decline);
    expect(screen.getByRole("textbox")).toBe(box);
    expect(box).toHaveValue(SENTENCE);
    expect(box).not.toHaveFocus();
    // The second approach is still waiting for the pusher's next slot.
    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "From the east on Roosevelt Rd" }));
    });
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "Don't save" }));
    expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull();
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    await waitFor(async () =>
      expect(await live()).toMatchObject({ ended: "CANCELLED", words: "" }),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 100)));
    const cleared = await live();
    expect(cleared).toMatchObject({ ended: "CANCELLED", words: "" });
    expect(cleared).not.toHaveProperty("fromLeg");
    expect(cleared).not.toHaveProperty("movement");
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
  });
});

describe("CornerLoop: a changed reading on the big screen", () => {
  it("shows the server's arrow on the big screen when it redraws the one waiting for Save", async () => {
    const db = await roomDatabase();
    stubTab();
    handlers["accounts:add"].mockRejectedValueOnce(
      new ConvexError({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" }),
    );
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(SCREEN_LINE);
    const roomId = await db.run(async (ctx) => (await ctx.db.query("rooms").unique())!._id);
    const live = async () => (await db.run(async (ctx) => await ctx.db.get("rooms", roomId)))?.live;
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(async () =>
      expect(await live()).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT" }),
    );
    await save(false);
    await screen.findByText(/^Your words now read: turning right/);
    await waitFor(
      async () => expect(await live()).toMatchObject({ fromLeg: "roosevelt-w", movement: "RIGHT" }),
      { timeout: PUSH_EVERY_MS + 1000 },
    );
  });

  it("a refusal that arrives after the page left the corner draws nothing on the big screen", async () => {
    const db = await roomDatabase();
    stubTab();
    let refuse: (error: unknown) => void = () => {};
    handlers["accounts:add"].mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuse = reject;
        }),
    );
    const view = render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(SCREEN_LINE);
    const roomId = await db.run(async (ctx) => (await ctx.db.query("rooms").unique())!._id);
    const live = async () => (await db.run(async (ctx) => await ctx.db.get("rooms", roomId)))?.live;
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(async () =>
      expect(await live()).toMatchObject({ fromLeg: "roosevelt-w", movement: "LEFT" }),
    );
    await save(false);
    view.unmount();
    await act(async () => {
      refuse(
        new ConvexError({ code: "READING_CHANGED", fromLeg: "roosevelt-w", movement: "RIGHT" }),
      );
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 300)));
    expect(await live()).not.toMatchObject({ movement: "RIGHT" });
  });
});

describe("CornerLoop: tap", () => {
  it.each([
    ["denied", "Mic blocked", "Match"],
    ["cap", "Voice is off for today. Type what happened below.", "First here"],
  ])("shows the new tap stamp after mic failure (%s)", async (reason, message, stamp) => {
    fakeSpeech.voice = fakeVoice({ micRefused: reason === "denied" });
    handlers["speech:mintToken"].mockResolvedValue({
      ok: false,
      reason: "DAILY_LIMIT",
      retryAfterMs: 60000,
    });
    if (reason === "cap")
      handlers["accounts:add"].mockResolvedValue({ ...ADDED, stamp: "FIRST_HERE", matchCount: 0 });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Tell what happened" }));
    await screen.findByText(message);
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    fireEvent.click(screen.getByRole("button", { name: "Left" }));
    await save(false);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-account", "acc1"));
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByText(stamp)).toBeVisible();
    if (reason === "denied") {
      fireEvent.click(screen.getByRole("button", { name: "Tell what happened" }));
      expect(await screen.findByText(message)).toBeVisible();
    }
  });

  it("a tapped leg and turn give the same Movement and the same claim as the typed words", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    fireEvent.click(screen.getByRole("button", { name: "Left" }));
    await save(false);

    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    const [args] = handlers["accounts:add"].mock.calls[0];
    expect(args).toMatchObject({ engine: "tap", fromLeg: "roosevelt-w", movement: "LEFT" });
    const lexicon = CORNER_LEXICONS["chi-halsted-roosevelt"];
    const tapped = parseFinal(args.text, lexicon);
    const typed = parseFinal("Turning left from Roosevelt Rd onto Halsted St.", lexicon);
    expect(args.text).toBe("Turning left from Roosevelt Rd onto Halsted St.");
    expect(tapped).toEqual(typed);
    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-engine", "tap"),
    );
  });
});

// Exercise the real room and account mutations and public query in memory.
async function roomDatabase() {
  const db = convexTest(schema, modules);
  const { corner } = queries["corners:pile"] as NonNullable<CornerPile>;
  const { _id, _creationTime, ...fields } = corner;
  void _id;
  void _creationTime;
  await db.run((ctx) =>
    ctx.db.insert("corners", {
      ...fields,
      legs: LEGS.map(({ legId, name, bearingDeg }) => ({ legId, name, bearingDeg })),
    }),
  );
  handlers["rooms:open"] = vi.fn((args) => db.mutation(api.rooms.open, args));
  handlers["rooms:pushPartial"] = vi.fn((args) => db.mutation(api.rooms.pushPartial, args));
  handlers["rooms:stop"] = vi.fn((args) => db.mutation(api.rooms.stop, args));
  handlers["accounts:add"] = vi.fn((args) => db.mutation(api.accounts.add, args));
  return db;
}

describe("CornerLoop: judge room", () => {
  it("counts only the public save after the judge saves with public consent", async () => {
    vi.stubEnv("SW_CLERK_MODE", "bypass");
    const db = await roomDatabase();
    const slug = "chi-halsted-roosevelt";
    const refresh = async () => {
      queries["corners:live"] = await db.query(api.corners.live, { slug });
    };
    await refresh();
    const judge = <CornerLoop corner={slug} kind="judge" />;
    const view = render(judge);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.getByText("Judge room. Saving here adds 0 to the public count.")).toBeVisible();
    const before = screen.getByTestId("count-line").textContent;
    expect(before).toMatch(/0 near-miss reports from people yet\./);
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(true);
    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
    );
    expect(handlers["rooms:open"]).toHaveBeenCalledWith(expect.objectContaining({ kind: "judge" }));
    await waitFor(async () =>
      expect((await db.run((ctx) => ctx.db.query("accounts").unique()))?.status).toBe("published"),
    );
    await refresh();
    view.rerender(<CornerLoop corner={slug} kind="judge" />);
    expect(screen.getByTestId("count-line").textContent).toBe(before);
    expect(await db.run((ctx) => ctx.db.query("accounts").collect())).toMatchObject([
      { pile: "judge", status: "published" },
    ]);
    view.unmount();
    const main = render(<CornerLoop corner={slug} kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(true);
    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
    );
    await waitFor(async () => {
      await refresh();
      expect(queries["corners:live"]).toMatchObject({ neighboursPublic: 1 });
    });
    main.rerender(<CornerLoop corner={slug} kind="public" />);
    expect(screen.getByTestId("count-line")).toHaveTextContent(/1 near-miss report from people/);
  });
});

describe("CornerLoop: switching input", () => {
  it("Tap it while listening stops the microphone and the stream, and a late turn changes nothing", async () => {
    const voice = fakeVoice();
    const micClose = vi.fn(async () => {});
    voice.openMic.mockImplementation(async () => ({ sampleRate: 48_000, close: micClose }));
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"] = vi.fn(async () => OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await pressTalk();
    act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
      // A turn the socket was already sending when the person switched.
      voice.turn(turnOf(0, "A car on Roosevelt turning left onto Halsted", false));
    });
    await waitFor(() => expect(micClose).toHaveBeenCalledTimes(1));
    expect(voice.closes).toHaveLength(1);
    expect(screen.getByText("Tap the street they came along.")).toBeVisible();
    expect(screen.queryByTestId("voice-arrow")).toBeNull();
    expect(screen.queryByText("Roosevelt")).toBeNull();
    expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  });
});

describe("CornerLoop: the second screen", () => {
  it.each(["opening", "ready"])(
    "focuses the %s tab on a second Big screen click",
    async (phase) => {
      const { tab, open } = stubTab();
      render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
      const button = await screen.findByRole("button", { name: "Big screen" });
      fireEvent.click(button);
      if (phase === "ready") await screen.findByText(SCREEN_LINE);
      fireEvent.click(button);
      await screen.findByText(SCREEN_LINE);
      expect(open).toHaveBeenCalledOnce();
      expect(tab.focus).toHaveBeenCalledOnce();
      tab.closed = true;
      const next = stubTab();
      fireEvent.click(button);
      await waitFor(() => expect(next.tab.location.href).toContain("/r/room1"));
      expect(open).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["Proof", "another room", "unreadable location"])(
    "stops sharing when the screen leaves for %s",
    async (destination) => {
      const { tab } = stubTab();
      const voice = fakeVoice();
      fakeSpeech.voice = voice;
      handlers["speech:mintToken"].mockResolvedValue(OK_MINT);
      render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
      await screen.findByText(SCREEN_LINE);
      await pressTalk();
      if (destination === "unreadable location") {
        Object.defineProperty(tab, "location", {
          get() {
            throw new DOMException("Blocked", "SecurityError");
          },
        });
      } else {
        tab.location.href = destination === "Proof" ? "/proof" : "/c/chi-halsted-roosevelt/r/room2";
      }
      act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
      expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
      fireEvent(window, new Event("focus"));
      expect(screen.queryByText(SCREEN_LINE)).toBeNull();
    },
  );

  it("drops queued words if the screen closes before the next tab check", async () => {
    const { tab } = stubTab();
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"].mockResolvedValue(OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(SCREEN_LINE);
    await pressTalk();
    // Advance only the pusher timer. The tab check still uses the real interval.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      act(() => voice.turn(turnOf(0, "A car", false)));
      act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
      expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
      tab.closed = true;
      act(() => {
        vi.advanceTimersByTime(PUSH_EVERY_MS);
      });
      expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(SCREEN_LINE)).toBeNull();
      expect(handlers["rooms:stop"]).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "CANCELLED" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("describes the mic and typed box with one sharing notice while connected", async () => {
    const { tab } = stubTab();
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    const mic = await screen.findByRole("button", { name: "Tell what happened" });
    expect(mic).not.toHaveAttribute("aria-describedby");
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    const notice = await screen.findByText(/big screen/i, { selector: "p" });
    expect.soft(notice).toHaveTextContent(SCREEN_LINE);
    expect.soft(mic).toHaveAccessibleDescription(SCREEN_LINE);
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    const box = screen.getByRole("textbox");
    expect.soft(box).toHaveAccessibleDescription(SCREEN_LINE);
    expect.soft(mic).toHaveAccessibleDescription(SCREEN_LINE);
    expect(screen.getAllByText(/big screen/i, { selector: "p" })).toHaveLength(1);
    tab.closed = true;
    fireEvent(window, new Event("focus"));
    expect(box).not.toHaveAttribute("aria-describedby");
    expect(mic).not.toHaveAttribute("aria-describedby");
  });

  it("retires the old screen when a save retry replaces the room", async () => {
    stubTab();
    handlers["rooms:open"].mockResolvedValueOnce({
      roomId: "expired",
      expiresAt: Date.now() + 864e5,
    });
    handlers["accounts:add"].mockRejectedValueOnce(new ConvexError({ code: "EXPIRED" }));
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(SCREEN_LINE);
    await typeIt(SENTENCE);
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await landed();
    expect(handlers["accounts:add"].mock.calls.map(([args]) => args.roomId)).toEqual([
      "expired",
      "room1",
    ]);
    expect(screen.queryByText(SCREEN_LINE)).toBeNull();
    expect(handlers["rooms:stop"]).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ roomId: "expired", reason: "CANCELLED" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    fireEvent.click(screen.getByRole("button", { name: "From the east on Roosevelt Rd" }));
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(1);
  });

  it.each(["judge", "public"] as const)(
    "puts Big screen beside Tell in a %s room",
    async (kind) => {
      // Only a judge room's big screen shows the words.
      const line = kind === "judge" ? JUDGE_SCREEN_LINE : SCREEN_LINE;
      const { tab } = stubTab();
      render(<CornerLoop corner="chi-halsted-roosevelt" kind={kind} />);
      const tell = await screen.findByRole("button", { name: "Tell what happened" });
      const button = screen.getByRole("button", { name: "Big screen" });
      expect(button).toBeVisible();
      expect(button.querySelector("svg")).toBeInTheDocument();
      expect(tell.nextElementSibling).toBe(button);
      expect(screen.queryByText(line)).toBeNull();
      fireEvent.click(button);
      expect(await screen.findByText(line)).toBe(tell.parentElement?.previousElementSibling);
      fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
      expect(screen.getByText(line)).toBeVisible();
      tab.closed = true;
      fireEvent(window, new Event("focus"));
      expect(screen.queryByText(line)).toBeNull();
    },
  );

  it("does not share or open a room when the popup is blocked", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    expect(screen.getByText("The big screen did not open.")).toBeVisible();
    expect(screen.queryByText(SCREEN_LINE)).toBeNull();
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await screen.findByRole("button", { name: "Don't save" });
    expect(handlers["rooms:open"]).not.toHaveBeenCalled();
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
  });

  it("drops a declined arrow while the room is still opening", async () => {
    const { tab } = stubTab();
    let finish!: () => void;
    const opening = new Promise<void>((resolve) => {
      finish = resolve;
    });
    handlers["rooms:open"].mockImplementationOnce(async () => {
      await opening;
      return { roomId: "room1", expiresAt: Date.now() + 864e5 };
    });
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await waitFor(() => expect(handlers["rooms:open"]).toHaveBeenCalledOnce());
    expect(screen.queryByText(SCREEN_LINE)).toBeNull();
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    fireEvent.click(await screen.findByRole("button", { name: "Don't save" }));
    await act(async () => finish());
    await waitFor(() => expect(tab.location.href).toContain("/r/room1"));
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
  });

  it.each(["Tap it", "Play a real account"])(
    "clears the shared draft when %s replaces it",
    async (name) => {
      stubTab();
      vi.spyOn(replay, "hasReplay").mockReturnValue(true);
      render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
      await screen.findByText(SCREEN_LINE);
      await typeIt(SENTENCE);
      fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
      await waitFor(() => expect(handlers["rooms:pushPartial"]).toHaveBeenCalledOnce());
      await act(async () => fireEvent.click(screen.getByRole("button", { name })));
      expect(handlers["rooms:stop"]).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "CANCELLED", roomId: "room1" }),
      );
    },
  );

  it("opens a room and mints once but sends no voice words if sharing starts mid session", async () => {
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"].mockResolvedValue(OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await pressTalk();
    expect(handlers["rooms:open"]).toHaveBeenCalledTimes(1);
    expect(handlers["speech:mintToken"]).toHaveBeenCalledTimes(1);
    expect(handlers["speech:mintToken"]).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: "room1" }),
    );
    act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
    expect(screen.getByText("Roosevelt")).toBeVisible();
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();

    // This session started before the notice. Only the next session may share words.
    stubTab();
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    expect(await screen.findByText(SCREEN_LINE)).toBeVisible();
    act(() => voice.turn(turnOf(0, SENTENCE, false)));
    expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-engine", "voice");
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
    await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
    await screen.findByRole("button", { name: "From the west on Roosevelt Rd" });
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
    expect(handlers["rooms:stop"]).not.toHaveBeenCalled();
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
  });

  it("with no second screen open, a telling by voice or by typing writes nothing to the room", async () => {
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"] = vi.fn(async () => OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.queryByText(SCREEN_LINE)).toBeNull();

    await pressTalk();
    act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
    await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    fireEvent.click(await screen.findByRole("button", { name: "Don't save" }));

    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 100)));
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();
    expect(handlers["rooms:stop"]).not.toHaveBeenCalled();
  });

  it("shares a judge room's spoken words with its big screen", async () => {
    stubTab();
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"] = vi.fn(async () => OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="judge" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await screen.findByText(JUDGE_SCREEN_LINE);
    await pressTalk();
    act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
    await waitFor(() =>
      expect(handlers["rooms:pushPartial"]).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: "room1", words: "A car on Roosevelt", engine: "voice" }),
      ),
    );
  });

  it("once opened, says so before the mic starts, shares the arrow without the words, and clears it at stop and at Don't save", async () => {
    const { tab, open } = stubTab();
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"] = vi.fn(async () => OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));

    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(SCREEN_LINE)).toBeVisible();
    await waitFor(() => expect(tab.location.href).toBe("/c/chi-halsted-roosevelt/r/room1"));
    expect(tab.opener).toBeNull();
    expect(voice.openMic).not.toHaveBeenCalled();
    expect(handlers["rooms:pushPartial"]).not.toHaveBeenCalled();

    await pressTalk();
    expect(voice.openMic).toHaveBeenCalledTimes(1);
    act(() => voice.turn(turnOf(0, "A car on Roosevelt", false)));
    await waitFor(() =>
      expect(handlers["rooms:pushPartial"]).toHaveBeenCalledWith(
        // A public room gets the arrow, never the words.
        expect.objectContaining({ roomId: "room1", words: "", engine: "voice" }),
      ),
    );
    expect(handlers["rooms:pushPartial"].mock.calls.every(([a]) => a.words === "")).toBe(true);

    // The session stops: its words leave the room at once.
    await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
    await waitFor(() =>
      expect(handlers["rooms:stop"]).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: "room1", reason: "STOPPED" }),
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await waitFor(
      () =>
        expect(handlers["rooms:pushPartial"].mock.calls.at(-1)?.[0]).toMatchObject({
          fromLeg: "roosevelt-w",
          movement: "LEFT",
          words: "",
        }),
      { timeout: PUSH_EVERY_MS * 2 },
    );

    // Don't save: the arrow leaves the room too, and nothing waiting lands after it.
    fireEvent.click(await screen.findByRole("button", { name: "Don't save" }));
    await waitFor(() =>
      expect(handlers["rooms:stop"]).toHaveBeenLastCalledWith(
        expect.objectContaining({ roomId: "room1", reason: "CANCELLED" }),
      ),
    );
    const pushes = handlers["rooms:pushPartial"].mock.calls.length;
    await act(() => new Promise((resolve) => setTimeout(resolve, PUSH_EVERY_MS + 100)));
    expect(handlers["rooms:pushPartial"]).toHaveBeenCalledTimes(pushes);
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
  });
});

describe("CornerLoop: the model street check", () => {
  const NO_STREET = "A car turning left almost hit me while I was walking.";
  const PICK_LINE = "Which way were they coming? Tap a street.";
  const ROOSEVELT = ["From the west on Roosevelt Rd", "From the east on Roosevelt Rd"];
  const HALSTED = ["From the north on Halsted St", "From the south on Halsted St"];

  async function tellByVoice(text: string) {
    const voice = fakeVoice();
    fakeSpeech.voice = voice;
    handlers["speech:mintToken"] = vi.fn(async () => OK_MINT);
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await pressTalk();
    await act(async () => voice.turn(turnOf(0, text, true)));
  }

  it("marks the approaches on the street the model read, and the person can still pick another", async () => {
    handlers["gateway:check"] = vi.fn(async () => ({
      ok: true,
      fromStreet: "roosevelt",
      movement: "LEFT",
    }));
    await tellByVoice(NO_STREET);

    expect(await screen.findByText("A model suggests Roosevelt Rd. Tap a street.")).toBeVisible();
    expect(handlers["gateway:check"]).toHaveBeenCalledTimes(1);
    const [args] = handlers["gateway:check"].mock.calls[0];
    expect(args).toMatchObject({ corner: "chi-halsted-roosevelt", text: NO_STREET });
    expect(args.keyHash).toMatch(/^[0-9a-f]{64}$/);
    for (const name of ROOSEVELT) {
      const button = screen.getByRole("button", { name: name + ", suggested from your words" });
      expect(button).toHaveAttribute("data-suggested", "true");
    }
    for (const name of HALSTED) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute("data-suggested");
    }

    // A suggestion is not a pick: the person taps Halsted and the save carries Halsted.
    fireEvent.click(screen.getByRole("button", { name: HALSTED[0] }));
    await save(false);
    await waitFor(() => expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1));
    expect(handlers["accounts:add"].mock.calls[0][0]).toMatchObject({
      fromLeg: "halsted-n",
      engine: "voice",
    });
  });

  it("never sends typed words to the model", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(NO_STREET);
    expect(await screen.findByText(PICK_LINE)).toBeVisible();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(handlers["gateway:check"]).not.toHaveBeenCalled();
  });

  it.each([
    ["is off", async () => ({ ok: false, reason: "OFF" })],
    ["times out", async () => ({ ok: false, reason: "TIMEOUT" })],
    ["throws", async () => Promise.reject(new Error("network"))],
    ["reads another turn", async () => ({ ok: true, fromStreet: "roosevelt", movement: "RIGHT" })],
    [
      "names a street not at this corner",
      async () => ({ ok: true, fromStreet: "harrison", movement: "LEFT" }),
    ],
  ])("leaves the pick as it was when the check %s", async (_case, answer) => {
    handlers["gateway:check"] = vi.fn(answer);
    await tellByVoice(NO_STREET);
    await waitFor(() => expect(handlers["gateway:check"]).toHaveBeenCalledTimes(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByText(PICK_LINE)).toBeVisible();
    for (const name of [...ROOSEVELT, ...HALSTED]) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute("data-suggested");
    }
  });

  it.each(["A car turning left onto Halsted almost hit me.", "A car on Roosevelt turned left."])(
    "never asks the model when every option lies on one street: %s",
    async (text) => {
      await tellByVoice(text);
      expect(await screen.findByText(PICK_LINE)).toBeVisible();
      expect(screen.getByRole("button", { name: ROOSEVELT[0] })).toBeVisible();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(handlers["gateway:check"]).not.toHaveBeenCalled();
    },
  );

  it("ignores an answer once a new voice session starts", async () => {
    let answer!: (value: unknown) => void;
    handlers["gateway:check"] = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await tellByVoice(NO_STREET);
    await waitFor(() => expect(handlers["gateway:check"]).toHaveBeenCalledTimes(1));
    // The person starts telling again before the first answer comes back.
    await pressTalk();
    await act(async () => answer({ ok: true, fromStreet: "roosevelt", movement: "LEFT" }));
    expect(screen.queryByText(/A model suggests/)).toBeNull();
    expect(document.querySelectorAll("[data-suggested]")).toHaveLength(0);
  });

  it("ignores an answer for an earlier telling", async () => {
    let answer!: (value: unknown) => void;
    handlers["gateway:check"] = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await tellByVoice(NO_STREET);
    await waitFor(() => expect(handlers["gateway:check"]).toHaveBeenCalledTimes(1));
    // A new telling by typing replaces the spoken one while its check is still out.
    await typeIt(NO_STREET);
    expect(await screen.findByText(PICK_LINE)).toBeVisible();
    await act(async () => answer({ ok: true, fromStreet: "roosevelt", movement: "LEFT" }));
    expect(screen.getByText(PICK_LINE)).toBeVisible();
    for (const name of ROOSEVELT) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute("data-suggested");
    }
  });

  it("ignores an answer that arrives after the person picked", async () => {
    let answer!: (value: unknown) => void;
    handlers["gateway:check"] = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await tellByVoice(NO_STREET);
    await waitFor(() => expect(handlers["gateway:check"]).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: HALSTED[1] }));
    await screen.findByRole("region", { name: "Check your words" });
    await act(async () => answer({ ok: true, fromStreet: "roosevelt", movement: "LEFT" }));
    expect(screen.getByRole("region", { name: "Check your words" })).toBeVisible();
    expect(screen.queryByText(/A model suggests/)).toBeNull();
    expect(screen.queryByTestId("leg-picker")).toBeNull();
  });
});

describe("CornerPage: movement links", () => {
  const path = "/c/chi-halsted-roosevelt";

  it("reopens the tapped pile and count without saving or landing a second account", async () => {
    const view = render(<ConnectedApp />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    const entry = history.state;
    const length = history.length;
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    fireEvent.click(screen.getByRole("button", { name: "From the west on Roosevelt Rd" }));
    fireEvent.click(screen.getByRole("button", { name: "Left" }));
    expect(location.search).not.toContain("move");
    await save(false);
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    const count = screen.getByText("Same way as 2 on file").textContent!;
    expect(location.search).toBe("?move=roosevelt-w%3ALEFT&nointro");
    expect(history.state).toEqual(entry);
    expect(history.length).toBe(length);
    view.unmount();

    render(<ConnectedApp />);
    expect(await screen.findByText(count)).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
    expect(handlers["accounts:add"]).toHaveBeenCalledTimes(1);
    expect(lands).toHaveLength(1);
    expect(screen.getByTestId("loop")).not.toHaveAttribute("data-account");
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    expect(location.search).toBe("?nointro");
    expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit");
  });

  it("keeps the selected pile when the roads arrive after the records", async () => {
    const roads = await cornerFiles.loadCornerGeometry("chi-halsted-roosevelt");
    let finish!: () => void;
    vi.spyOn(cornerFiles, "loadCornerGeometry").mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(roads);
      }),
    );
    history.replaceState(null, "", path + "?nointro&move=halsted-n:STRAIGHT");
    render(<ConnectedApp />);
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "1"),
    );
    await act(async () => finish());
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "1");
    expect(screen.getByText("Same way as 1 on file")).toBeVisible();
  });

  it("counts and lights a crash whose second vehicle moved the same way", async () => {
    const pile = queries["corners:pile"] as { records: typeof RECORDS };
    const second = { ...RECORDS[0]!, _id: "r3", x: 4, otherMovements: ["halsted-n:STRAIGHT"] };
    queries["corners:pile"] = { ...pile, records: [...RECORDS, second] };
    history.replaceState(null, "", path + "?nointro&move=halsted-n:STRAIGHT");
    render(<ConnectedApp />);
    expect(await screen.findByText("Same way as 2 on file")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "2"),
    );
  });

  it("waits for this corner's records and keeps the movement when leaving judge mode", async () => {
    const pile = queries["corners:pile"];
    queries["corners:pile"] = undefined;
    history.replaceState(null, "", path + "?judge&move=roosevelt-w:LEFT");
    const view = render(<ConnectedApp />);
    await screen.findByText(/^Judge room\./);
    expect(screen.queryByText(/Same way as/)).toBeNull();
    queries["corners:pile"] = pile;
    view.rerender(<ConnectedApp />);
    expect(await screen.findByText("Same way as 2 on file")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Leave judge room" }));
    expect(location.search).toBe("?move=roosevelt-w%3ALEFT");
    expect(screen.queryByText(/^Judge room\./)).toBeNull();
    expect(await screen.findByText("Same way as 2 on file")).toBeVisible();
    expect(handlers["rooms:open"]).not.toHaveBeenCalled();
  });

  it.each(["<script>", "atlantic-se:LEFT", "halsted-n:constructor"])(
    "ignores %s without showing the input or lighting any records",
    async (move) => {
      history.replaceState(null, "", path + "?move=" + move);
      render(<ConnectedApp />);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      expect(document.body.textContent).not.toContain(move);
      expect(screen.queryByText(/Same way as/)).toBeNull();
      expect(screen.getByTestId("record-layer")).not.toHaveAttribute("data-lit");
      expect(handlers["rooms:open"]).not.toHaveBeenCalled();
    },
  );
});

describe("CornerPage: copy link", () => {
  const path = "/c/chi-halsted-roosevelt";

  it("copies only the corner, judge flag and selection and announces success for two seconds", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    history.replaceState(
      null,
      "",
      path + "?judge=1&nointro&move=roosevelt-w:LEFT&room=private#words",
    );
    render(<ConnectedApp />);
    await screen.findByText("Same way as 2 on file");
    const button = screen.getByRole("button", { name: "Copy link" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        fireEvent.click(button);
      });
      expect(writeText).toHaveBeenCalledWith(
        location.origin + path + "?judge&move=roosevelt-w%3ALEFT",
      );
      expect(screen.getByText("Copied").closest('[aria-live="polite"]')).toBeVisible();
      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(button).toHaveTextContent("Copied");
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(button).toHaveTextContent("Copy link");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["missing", "denied"])(
    "selects a read-only link when clipboard access is %s",
    async (mode) => {
      const clipboard =
        mode === "missing"
          ? undefined
          : { writeText: vi.fn().mockRejectedValue(new Error("denied")) };
      vi.stubGlobal("navigator", { clipboard });
      history.replaceState(null, "", path + "?move=%3Cscript%3E&account=private");
      render(<ConnectedApp />);
      fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
      const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Corner link" });
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute("readonly");
      expect(input).toHaveValue(location.origin + path);
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
      expect(screen.queryByText("Copied")).toBeNull();
    },
  );
});

describe("CornerPage: the room kind", () => {
  const path = "/c/chi-halsted-roosevelt";

  function openJudge() {
    window.history.replaceState(null, "", "/c/chi-halsted-roosevelt?judge&nointro");
    return render(<ConnectedApp />);
  }

  it.each(["Proof", "About"])(
    "returns from %s by the corner link and opens a judge room",
    async (page) => {
      openJudge();
      await screen.findByText(/^Judge room\./);
      fireEvent.click(screen.getByRole("link", { name: page }));
      expect(screen.getByRole("heading", { level: 1, name: page })).toBeVisible();
      fireEvent.click(within(screen.getByTestId("corner-label")).getByRole("link"));
      expect(window.location.search).toBe("?judge");
      expect(await screen.findByText(/^Judge room\./)).toBeVisible();
      stubTab();
      fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
      await waitFor(() =>
        expect(handlers["rooms:open"]).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "judge" }),
        ),
      );
    },
  );

  it("carries judge through stories, home, corner choices and the judges anchor", () => {
    openJudge();
    function follow(name: string, href: string) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("href", href);
      fireEvent.click(link);
    }
    follow("Stories", path + "/stories?judge");
    follow("Corner", path + "?judge");
    follow("Sorry Wave, home", "/?judge");
    const choices = within(screen.getByRole("navigation", { name: "Corners" }));
    for (const link of choices.getAllByRole("link")) {
      expect(link.getAttribute("href")).toMatch(/\?judge$/);
    }
    follow("For judges", "/about?judge#judges");
    expect(window.location.hash).toBe("#judges");
    follow("Proof", "/proof?judge");
    follow("About", "/about?judge");
  });

  it("keeps judge on a plain corner reload and leaves even without a query", async () => {
    openJudge().unmount();
    window.history.replaceState(null, "", path);
    const view = render(<ConnectedApp />);
    await screen.findByTestId("loop");
    expect(screen.getByText(/^Judge room\./)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Leave judge room" }));
    expect(screen.queryByText(/^Judge room\./)).toBeNull();
    expect(screen.getByRole("link", { name: "Proof" })).toHaveAttribute("href", "/proof");
    view.unmount();
    render(<ConnectedApp />);
    await screen.findByTestId("loop");
    expect(screen.queryByText(/^Judge room\./)).toBeNull();
  });

  it("Leave judge room clears the draft and consent before a public room opens", async () => {
    openJudge();
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    const sheet = await screen.findByRole("region", { name: "Check your words" });
    fireEvent.click(within(sheet).getByRole("checkbox"));
    const { tab } = stubTab();
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    expect(await screen.findByText(JUDGE_SCREEN_LINE)).toBeVisible();
    expect(tab.location.href).toBe(path + "/r/room1?judge");

    fireEvent.click(screen.getByRole("button", { name: "Leave judge room" }));
    const params = new URLSearchParams(window.location.search);
    expect(params.has("judge")).toBe(false);
    expect(params.has("nointro")).toBe(true);

    expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull();
    expect(screen.queryByText(/^Judge room\./)).toBeNull();
    expect(screen.queryByText(JUDGE_SCREEN_LINE)).toBeNull();
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.queryByRole("region", { name: "Check your words" })).toBeNull();
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Big screen" }));
    await waitFor(() =>
      expect(handlers["rooms:open"]).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "public" }),
      ),
    );
  });
});

describe("CornerLoop: replay", () => {
  it("shows no recorded-example button while no recording ships", async () => {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.queryByRole("button", { name: /play a real account/i })).toBeNull();
  });
});

// A fresh clone: Georgia's rows never enter the repo, so its corners answer null (corners.pile).
describe("CornerLoop: a corner with no crash records on this server", () => {
  const NONE = "No crash records are loaded for this corner.";
  const OPEN = "Open Halsted St and Roosevelt Rd";

  it("says so and opens the Chicago corner instead of waiting for ever", async () => {
    queries["corners:pile"] = null;
    queries["corners:live"] = null;
    render(<CornerLoop corner="ga-chastain-frey" kind="public" />);
    expect(await screen.findByText(NONE)).toBeVisible();
    expect(screen.getByRole("link", { name: OPEN })).toHaveAttribute(
      "href",
      "/c/chi-halsted-roosevelt",
    );
    expect(screen.queryByTestId("loop")).toBeNull();
  });

  it("offers no link from the Chicago corner to itself", async () => {
    queries["corners:pile"] = null;
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    expect(await screen.findByText(NONE)).toBeVisible();
    expect(screen.queryByRole("link", { name: OPEN })).toBeNull();
  });

  it("says nothing of it while the records load, and opens the loop once they are in", async () => {
    const pile = queries["corners:pile"];
    queries["corners:pile"] = undefined;
    const view = render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    expect(await screen.findByTestId("loop")).toHaveAttribute("data-ready", "false");
    expect(screen.queryByText(NONE)).toBeNull();
    queries["corners:pile"] = null;
    view.rerender(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    expect(await screen.findByText(NONE)).toBeVisible();
    queries["corners:pile"] = pile;
    view.rerender(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(screen.queryByText(NONE)).toBeNull();
  });
});

describe("CornerLoop: geometry recovery", () => {
  const LOADING = "The corner is loading. The arrow draws when it is ready.";
  /** A judge room whose first geometry download failed and whose second waits for `arrive`. */
  async function sampleWhileLoading() {
    vi.resetModules();
    const { loadKernel } = await import("../kernel/load");
    const { default: LoopPanel } = await import("./LoopPanel");
    // The mock's own loader, typed as the real one: it builds the test kernel.
    const load = vi.mocked(loadKernel).getMockImplementation()!;
    let arrive!: () => void;
    vi.mocked(loadKernel)
      .mockClear()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            arrive = () => resolve(load());
          }),
      );
    const host = document.createElement("div");
    await act(async () => {
      render(
        <LoopPanel
          corner="chi-halsted-roosevelt"
          kind="judge"
          pile={queries["corners:pile"] as CornerPile}
          host={host}
          onLight={vi.fn()}
        />,
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Try the sample" }));
    expect(loadKernel).toHaveBeenCalledTimes(2);
    return { host, arrive: () => act(async () => arrive()) };
  }

  it("says the corner is loading while a sample waits on the geometry, then draws", async () => {
    const { host, arrive } = await sampleWhileLoading();
    expect(screen.getByText(LOADING)).toBeVisible();
    await arrive();
    expect(
      await within(host).findByRole("button", { name: "From the west on Roosevelt Rd" }),
    ).toBeEnabled();
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("drops a sample still waiting on the geometry once the words in the box change", async () => {
    const { host, arrive } = await sampleWhileLoading();
    fireEvent.change(screen.getByRole("textbox", { name: "Type what happened" }), {
      target: { value: "it was scary" },
    });
    expect(screen.queryByText(LOADING)).toBeNull();
    await arrive();
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
    expect(
      within(host).queryByRole("button", { name: "From the west on Roosevelt Rd" }),
    ).toBeNull();
    expect(handlers["accounts:add"]).not.toHaveBeenCalled();
  });

  it.each(["tap", "typed", "voice", "online", "sample"])(
    "retries a failed load on %s without remounting",
    async (action) => {
      // A fresh page for each failure, with its own module-level kernel cache.
      vi.resetModules();
      const { loadKernel } = await import("../kernel/load");
      const { default: LoopPanel } = await import("./LoopPanel");
      vi.mocked(loadKernel).mockClear().mockRejectedValueOnce(new Error("offline"));
      const host = document.createElement("div");
      const voice = fakeVoice();
      fakeSpeech.voice = voice;
      handlers["speech:mintToken"].mockResolvedValue(OK_MINT);
      await act(async () => {
        render(
          <LoopPanel
            corner="chi-halsted-roosevelt"
            kind={action === "sample" ? "judge" : "public"}
            pile={queries["corners:pile"] as CornerPile}
            host={host}
            onLight={vi.fn()}
          />,
        );
      });
      expect(loadKernel).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "false");
      if (action === "tap") fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
      if (action === "typed") await typeIt(SENTENCE);
      if (action === "voice") await pressTalk();
      if (action === "online") fireEvent(window, new Event("online"));
      // Try the sample needs the corner, not the geometry: its tap loads the geometry again.
      if (action === "sample")
        fireEvent.click(screen.getByRole("button", { name: "Try the sample" }));
      expect(loadKernel).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
      if (action === "voice") await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
      if (action !== "online") {
        expect(
          within(host).getByRole("button", { name: "From the west on Roosevelt Rd" }),
        ).toBeEnabled();
      }
    },
  );
});

describe("CornerLoop: the years view", () => {
  /** A browser that can draw the years view; the drawing's own canvas still gets its 2D fake. */
  function withWebGl2() {
    vi.stubGlobal("WebGL2RenderingContext", class {});
    const plain = {
      setTransform() {},
      clearRect() {},
      beginPath() {},
      arc() {},
      stroke() {},
      fill() {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) =>
      type === "webgl2" ? { getExtension: () => null } : plain) as never);
  }

  async function ready() {
    render(<CornerLoop corner="chi-halsted-roosevelt" kind="public" />);
    await waitFor(() => expect(screen.getByTestId("loop")).toHaveAttribute("data-ready", "true"));
  }

  async function saveTyped() {
    await typeIt(SENTENCE);
    fireEvent.click(await screen.findByRole("button", { name: "From the west on Roosevelt Rd" }));
    await save(false);
    return landed();
  }

  it("swaps the drawing for the years view in the same frame, and Now brings the same drawing back", async () => {
    withWebGl2();
    await ready();
    const frame = screen.getByTestId("stage");
    const now = within(frame).getByRole("radio", { name: "Now" });
    const years = within(frame).getByRole("radio", { name: "Years" });
    expect(now).toBeChecked();
    const drawing = screen.getByTestId("record-layer");
    expect(drawing).toBeVisible();
    expect(screen.queryByRole("button", { name: "Full width" })).toBeNull();

    fireEvent.click(years);
    expect(await within(frame).findByText("Test years")).toBeVisible();
    expect(years).toBeChecked();
    expect(drawing).not.toBeVisible();
    expect(screen.getByTestId("years-wide")).toHaveTextContent("frame");
    const full = within(frame).getByRole("button", { name: "Full width" });
    expect(full).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(full);
    expect(full).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("years-wide")).toHaveTextContent("wide");

    fireEvent.click(now);
    expect(screen.queryByText("Test years")).toBeNull();
    // The same drawing, kept while hidden, not a new one.
    expect(screen.getByTestId("record-layer")).toBe(drawing);
    expect(drawing).toBeVisible();
  });

  it("never opens the years view by itself after a save, and offers it beside the stamp", async () => {
    withWebGl2();
    await ready();
    const line = await saveTyped();
    expect(screen.getByRole("radio", { name: "Now" })).toBeChecked();
    expect(screen.queryByText("Test years")).toBeNull();
    const notice = line.closest<HTMLElement>("[role=status]")!;
    expect(within(notice).getByText("Match")).toBeVisible();
    fireEvent.click(within(notice).getByRole("button", { name: "See it across the years" }));
    expect(await screen.findByText("Test years")).toBeVisible();
    expect(screen.getByRole("radio", { name: "Years" })).toBeChecked();
    // The years view opens on the arrow just saved.
    const { movementKey } = lands[0]!.detail as { movementKey: string };
    expect(screen.getByTestId("years-land")).toHaveTextContent(`${movementKey} #1`);
  });

  it("brings the drawing back when a telling starts in the years view", async () => {
    withWebGl2();
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: "Years" }));
    await screen.findByText("Test years");
    fireEvent.click(screen.getByRole("button", { name: "Tap it" }));
    expect(screen.getByRole("radio", { name: "Now" })).toBeChecked();
    expect(screen.queryByText("Test years")).toBeNull();
    expect(screen.getByRole("button", { name: "From the west on Roosevelt Rd" })).toBeVisible();
  });

  it("without WebGL2, Years is disabled and a save offers no years link", async () => {
    await ready();
    expect(screen.getByRole("radio", { name: "Years (unavailable)" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Now" })).toBeChecked();
    await saveTyped();
    expect(screen.queryByRole("button", { name: "See it across the years" })).toBeNull();
  });

  it("goes back to the drawing for good when the years view fails", async () => {
    withWebGl2();
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: "Years" }));
    fireEvent.click(await screen.findByRole("button", { name: "Lose the context" }));
    expect(screen.getByRole("radio", { name: "Now" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Years (unavailable)" })).toBeDisabled();
    expect(screen.getByTestId("record-layer")).toBeVisible();
  });
});

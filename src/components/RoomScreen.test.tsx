import { render, screen, waitFor } from "@testing-library/react";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chicagoFile from "../../data/corners/chi-halsted-roosevelt.json";
import { SorryKernel } from "../kernel/api";
import { PILE_LIT_MARK } from "../motion/probe";
import { RoomScreen } from "./RoomScreen";

// TEST DATA: the records, counts and words below are made up for this test.

const queries: Record<string, unknown> = {};
const asked: Record<string, unknown[]> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    (asked[name] ??= []).push(args);
    return queries[name];
  },
}));

vi.mock("../kernel/load", () => ({
  loadKernel: async () => {
    const bytes = await readFile(join(process.cwd(), "convex/kernel/sorry_kernel.wasm"));
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return { kernel: new SorryKernel(instance) };
  },
}));

const RECORDS = [
  { _id: "r0", x: -20, y: -3, movementKey: "roosevelt-w:LEFT", collisionType: "ANGLE" },
  { _id: "r1", x: 10, y: 20, movementKey: "halsted-n:STRAIGHT", collisionType: "ANGLE" },
];

function setPile() {
  queries["corners:pile"] = {
    corner: {
      _id: "c1",
      _creationTime: 0,
      slug: "chi-halsted-roosevelt",
      title: "Test corner",
      city: "Test city",
      sourceKind: "arrows",
      radiusM: 40,
      legs: chicagoFile.legs,
      snapshotSha256: "0".repeat(64),
      windowStart: "2024-01-01",
      windowEnd: "2026-11-30",
      attribution: ["Crash data: test credit."],
      judgeDoor: true,
    },
    rowsHidden: false,
    records: RECORDS,
  };
}

function setLive(live: unknown, neighboursPublic = 4, room: unknown = undefined) {
  queries["corners:live"] = {
    recordsTotal: 2,
    neighboursPublic,
    byMovement: {},
    room: room === undefined ? { _id: "room1", kind: "public", expired: false, live } : room,
  };
}

/** A judge room: its view has no words, and its second screen reads them from judgeWords. */
function setJudge(live: unknown, words: string) {
  setLive(live, 4, { _id: "room1", kind: "judge", expired: false, live });
  queries["corners:judgeWords"] = { words };
}

let lands: CustomEvent[] = [];
const onLand = (e: Event) => lands.push(e as CustomEvent);

beforeEach(() => {
  lands = [];
  for (const k of Object.keys(asked)) delete asked[k];
  delete queries["corners:judgeWords"];
  window.addEventListener("bb:arrow-land", onLand);
  window.history.replaceState(null, "", "/c/chi-halsted-roosevelt/r/room1?nointro");
  setPile();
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
  window.removeEventListener("bb:arrow-land", onLand);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RoomScreen", () => {
  it("follows a public room's arrow with the engine that drew it, and never asks for words", async () => {
    setLive({ fromLeg: "roosevelt-w", movement: "LEFT", progress: 0.8, engine: "voice" });
    // Even if a words query answered, a public room's screen does not ask it or show words.
    queries["corners:judgeWords"] = { words: "planted words" };
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(asked["corners:live"]?.[0]).toEqual({ slug: "chi-halsted-roosevelt", roomId: "room1" });
    expect(asked["corners:judgeWords"]?.every((a) => a === "skip")).toBe(true);
    expect(screen.queryByTestId("room-words")).toBeNull();
    expect(document.body).not.toHaveTextContent("planted words");
    await waitFor(() => expect(screen.getByTestId("voice-arrow")).toBeVisible());
    const arrow = screen.getByTestId("voice-arrow");
    expect(arrow).toHaveAttribute("data-look", "solid");
    expect(arrow).toHaveAttribute("data-engine", "voice");
    expect(arrow).toHaveAttribute("data-from-leg", "roosevelt-w");
    expect(screen.getByText("Voice")).toBeVisible();
  });

  it("shows a judge room's words, read from judgeWords", () => {
    setJudge({ progress: 0.4, engine: "voice" }, "a car on Roosevelt turning left. i stopped.");
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(asked["corners:judgeWords"]?.at(-1)).toEqual({
      slug: "chi-halsted-roosevelt",
      roomId: "room1",
    });
    expect(screen.getByTestId("room-words")).toHaveTextContent(
      "A car on Roosevelt turning left. I stopped.",
    );
  });

  it("keeps the latest words in view as a long telling grows", () => {
    setJudge({ engine: "voice", progress: 0.2 }, "I stopped.");
    const view = render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    const words = screen.getByTestId("room-words");
    Object.defineProperty(words, "scrollHeight", { value: 800 });
    setJudge({ engine: "voice", progress: 0.4 }, "I stopped. A car turned.");
    view.rerender(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(words.scrollTop).toBe(800);
    expect(words).toHaveClass("overflow-y-auto", "wrap-anywhere");
  });

  it("scales the words for a wide screen", () => {
    setJudge({ engine: "voice", progress: 0.2 }, "I stopped.");
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(screen.getByTestId("room-words")).toHaveClass("text-[clamp(1.5rem,2.75vw,4rem)]");
  });

  it("keeps the data credit in a full row below the drawing and words", () => {
    setLive(null);
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    const credits = screen.getByTestId("credits");
    expect(credits).toHaveTextContent("Crash data: test credit.");
    expect(credits).toHaveClass("lg:col-span-2");
  });

  it.each(["MATCH", "FIRST_HERE"])("scales the %s stamp above the word size", (stamp) => {
    setLive({
      engine: "voice",
      progress: 1,
      landed: {
        accountId: "acc2",
        stamp,
        matchCount: stamp === "MATCH" ? 1 : 0,
        basis: "records",
        held: false,
      },
    });
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    const label = screen.getByText(stamp === "MATCH" ? "Match" : "First here");
    expect(label.closest("[data-stamp]")).toHaveClass("text-[clamp(1.75rem,3.5vw,5rem)]");
  });

  it("lands with the stamp, lights the pile and counts with the room's update", async () => {
    setLive(
      {
        fromLeg: "roosevelt-w",
        movement: "LEFT",
        progress: 1,
        engine: "typed",
        landed: {
          accountId: "acc1",
          matchCount: 1,
          stamp: "MATCH",
          basis: "records",
          held: false,
        },
      },
      5,
    );
    render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    await waitFor(() =>
      expect(screen.getByTestId("voice-arrow")).toHaveAttribute("data-look", "landed"),
    );
    expect(screen.getByText("Same way as 1 on file")).toBeVisible();
    expect(screen.getByText("Same way as 1 on file")).toHaveClass(
      "text-[clamp(1.5rem,2.75vw,4rem)]",
    );
    expect(screen.getByText("Match")).toBeVisible();
    // The pile lights just after the land, not in the same frame.
    await waitFor(() =>
      expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "1"),
    );
    expect(screen.getByTestId("count-line")).toHaveTextContent(/5 near-miss reports from people/);
    expect(lands.map((e) => e.detail)).toEqual([
      { slug: "chi-halsted-roosevelt", movementKey: "roosevelt-w:LEFT", id: "acc1" },
    ]);
  });

  it("lights the pile again for each land, even of the same movement", async () => {
    const live = (accountId: string) => ({
      fromLeg: "roosevelt-w",
      movement: "LEFT",
      progress: 1,
      engine: "typed",
      landed: { accountId, matchCount: 1, stamp: "MATCH", basis: "records", held: false },
    });
    const litMarks = () => performance.getEntriesByName(PILE_LIT_MARK, "mark").length;
    setLive(live("acc1"));
    const view = render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    await waitFor(() => expect(litMarks()).toBe(1));
    setLive(live("acc2"));
    view.rerender(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    // The second land is marked, then marked lit by its own light.
    expect(lands.map((e) => e.detail.id)).toEqual(["acc1", "acc2"]);
    await waitFor(() => expect(litMarks()).toBe(1));
    expect(screen.getByTestId("record-layer")).toHaveAttribute("data-lit", "1");
  });

  it("says so when the room is gone", () => {
    setLive(null, 0, null);
    render(<RoomScreen corner="chi-halsted-roosevelt" room="nope" />);
    expect(screen.getByText("This room is gone.")).toBeVisible();
    expect(screen.getByTestId("room-screen")).toHaveAttribute("data-room", "gone");
  });

  it("marks what it knows of its room: loading, its kind, ended or gone", () => {
    const state = () => screen.getByTestId("room-screen").getAttribute("data-room");
    delete queries["corners:live"];
    const { rerender } = render(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(state()).toBe("loading");
    setJudge(null, "");
    rerender(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(state()).toBe("judge");
    setLive(null);
    rerender(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(state()).toBe("public");
    setLive(null, 4, { _id: "room1", kind: "judge", expired: true, live: null });
    rerender(<RoomScreen corner="chi-halsted-roosevelt" room="room1" />);
    expect(state()).toBe("ended");
    expect(screen.getByText("This room has ended.")).toBeVisible();
  });
});

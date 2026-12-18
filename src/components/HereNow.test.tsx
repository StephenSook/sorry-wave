import { act, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESENCE_INTERVAL_MS } from "../../convex/presenceRules";
import { HereNow } from "./HereNow";
import { NO_PRESENCE_KEY } from "./presenceSkip";

let here: { count: number; more: boolean } | null | undefined;
let throws = false;
const beat = vi.fn();
const leave = vi.fn();
const queried: unknown[] = [];
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => {
    queried.push(args);
    if (throws && args !== "skip") throw new Error("TEST: the count query failed");
    return args === "skip" ? undefined : here;
  },
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "presence:heartbeat" ? beat : leave,
}));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function setVisible(visible: boolean) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (visible ? "visible" : "hidden"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** Lets answered heartbeats land. */
const settle = () => act(async () => {});
/** Moves the clock and lets every heartbeat it starts land. */
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Whether the count was ever subscribed for a corner. */
const subscribed = () => queried.some((a) => a !== "skip");

beforeEach(() => {
  vi.useFakeTimers();
  here = { count: 2, more: false };
  throws = false;
  queried.length = 0;
  beat.mockReset().mockResolvedValue({ ok: true });
  leave.mockReset().mockResolvedValue(null);
  setVisible(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("HereNow", () => {
  it("shows the count and nothing about who is there", async () => {
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(screen.getByText("2 here now")).toBeInTheDocument();
    expect(queried.at(-1)).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("is not a live region, so other tabs coming and going are not announced", async () => {
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    const count = screen.getByText("2 here now");
    // <output> is a status region with no attribute, so it is checked by its tag too.
    expect(
      count.closest("[aria-live], [role=status], [role=alert], [role=log], [role=timer], output"),
    ).toBeNull();
  });

  it("says the count stopped at the limit", async () => {
    here = { count: 50, more: true };
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(screen.getByText("50+ here now")).toBeInTheDocument();
  });

  it("subscribes to the count only after a heartbeat is taken", async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValue(new Promise((r) => (answer = r)));
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(subscribed()).toBe(false);
    answer({ ok: true });
    await settle();
    expect(queried.at(-1)).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("beats with the corner and a random tab id, then once every interval", async () => {
    render(<HereNow corner="nyc-atlantic-flatbush" />);
    await settle();
    expect(beat).toHaveBeenCalledTimes(1);
    const [args] = beat.mock.calls[0];
    expect(args.slug).toBe("nyc-atlantic-flatbush");
    expect(args.sessionId).toMatch(UUID);
    await wait(PRESENCE_INTERVAL_MS);
    await wait(PRESENCE_INTERVAL_MS);
    expect(beat).toHaveBeenCalledTimes(3);
    expect(new Set(beat.mock.calls.map(([a]) => a.sessionId)).size).toBe(1);
  });

  it("never has two heartbeats in flight, however long one takes", async () => {
    beat.mockReturnValue(new Promise(() => {}));
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await wait(PRESENCE_INTERVAL_MS * 20);
    expect(beat).toHaveBeenCalledTimes(1);
  });

  it("says goodbye when the tab hides, drops the count, and comes back when shown", async () => {
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    act(() => setVisible(false));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(leave.mock.calls[0][0]).toEqual(beat.mock.calls[0][0]);
    expect(queried.at(-1)).toBe("skip");
    expect(screen.queryByText(/here now/)).toBeNull();
    await wait(PRESENCE_INTERVAL_MS * 3);
    expect(beat).toHaveBeenCalledTimes(1);
    act(() => setVisible(true));
    await settle();
    expect(beat).toHaveBeenCalledTimes(2);
    expect(queried.at(-1)).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("says goodbye when the page closes", async () => {
    const { unmount } = render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    unmount();
    expect(leave).toHaveBeenCalledTimes(1);
    await wait(PRESENCE_INTERVAL_MS * 3);
    expect(beat).toHaveBeenCalledTimes(1);
  });

  it("says goodbye for a heartbeat that is answered after the page closed", async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValue(new Promise((r) => (answer = r)));
    const { unmount } = render(<HereNow corner="chi-halsted-roosevelt" />);
    unmount();
    expect(leave).not.toHaveBeenCalled();
    answer({ ok: true });
    await settle();
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("once a heartbeat is refused: no more beats, no count, no goodbye", async () => {
    beat.mockResolvedValue({ ok: false });
    const { unmount } = render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(screen.queryByText(/here now/)).toBeNull();
    await wait(PRESENCE_INTERVAL_MS * 3);
    act(() => setVisible(false));
    act(() => setVisible(true));
    unmount();
    expect(beat).toHaveBeenCalledTimes(1);
    expect(subscribed()).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it("a tab hidden and shown while a heartbeat is in flight keeps one session", async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValue(new Promise((r) => (answer = r)));
    render(<HereNow corner="chi-halsted-roosevelt" />);
    act(() => setVisible(false));
    act(() => setVisible(true));
    act(() => setVisible(false));
    act(() => setVisible(true));
    expect(beat).toHaveBeenCalledTimes(1);
    answer({ ok: true });
    await settle();
    expect(leave).not.toHaveBeenCalled();
    expect(screen.getByText("2 here now")).toBeInTheDocument();
  });

  it("a heartbeat taken after the tab hid is answered with a goodbye", async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValueOnce(new Promise((r) => (answer = r)));
    render(<HereNow corner="chi-halsted-roosevelt" />);
    act(() => setVisible(false));
    answer({ ok: true });
    await settle();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(subscribed()).toBe(false);
    act(() => setVisible(true));
    await settle();
    expect(beat).toHaveBeenCalledTimes(2);
    expect(queried.at(-1)).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("a tab that comes back is not counted again until a new heartbeat is taken", async () => {
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    act(() => setVisible(false));
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValueOnce(new Promise((r) => (answer = r)));
    queried.length = 0;
    act(() => setVisible(true));
    expect(subscribed()).toBe(false);
    answer({ ok: true });
    await settle();
    expect(queried.at(-1)).toEqual({ slug: "chi-halsted-roosevelt" });
  });

  it("a refusal that lands while the tab is hidden still stops it for good", async () => {
    let answer: (r: { ok: boolean }) => void = () => {};
    beat.mockReturnValue(new Promise((r) => (answer = r)));
    render(<HereNow corner="chi-halsted-roosevelt" />);
    act(() => setVisible(false));
    answer({ ok: false });
    await settle();
    act(() => setVisible(true));
    await wait(PRESENCE_INTERVAL_MS * 3);
    expect(beat).toHaveBeenCalledTimes(1);
    expect(subscribed()).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it("a counted tab whose next heartbeat is refused says goodbye once and stops", async () => {
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    beat.mockResolvedValue({ ok: false });
    await wait(PRESENCE_INTERVAL_MS);
    expect(beat).toHaveBeenCalledTimes(2);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/here now/)).toBeNull();
    await wait(PRESENCE_INTERVAL_MS * 3);
    act(() => setVisible(false));
    act(() => setVisible(true));
    expect(beat).toHaveBeenCalledTimes(2);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("each mount beats under its own id, so a late goodbye cannot remove a newer session", async () => {
    render(
      <StrictMode>
        <HereNow corner="chi-halsted-roosevelt" />
      </StrictMode>,
    );
    await settle();
    // StrictMode mounts, unmounts and mounts again: the first session says goodbye.
    expect(leave).toHaveBeenCalledTimes(1);
    const ids = beat.mock.calls.map(([a]) => a.sessionId);
    expect(new Set(ids).size).toBe(2);
    expect(leave.mock.calls[0][0].sessionId).toBe(ids[0]);
    await wait(PRESENCE_INTERVAL_MS);
    expect(beat.mock.calls.at(-1)?.[0].sessionId).toBe(ids[1]);
    expect(screen.getByText("2 here now")).toBeInTheDocument();
  });

  it("shows nothing, and keeps the page, when its query throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    throws = true;
    const { container } = render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing for an unknown corner or while loading", async () => {
    here = null;
    const { container, rerender } = render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(container).toBeEmptyDOMElement();
    here = undefined;
    rerender(<HereNow corner="chi-halsted-roosevelt" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("a browser that set the no-presence key sends no heartbeat and shows no count", async () => {
    localStorage.setItem(NO_PRESENCE_KEY, "1");
    const { container } = render(<HereNow corner="chi-halsted-roosevelt" />);
    await wait(PRESENCE_INTERVAL_MS * 2);
    expect(beat).not.toHaveBeenCalled();
    expect(subscribed()).toBe(false);
    expect(container).toBeEmptyDOMElement();
  });

  it("any other value of the no-presence key still counts the tab", async () => {
    localStorage.setItem(NO_PRESENCE_KEY, "0");
    render(<HereNow corner="chi-halsted-roosevelt" />);
    await settle();
    expect(beat).toHaveBeenCalledTimes(1);
    expect(screen.getByText("2 here now")).toBeInTheDocument();
  });
});

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { parseFinal } from "../../convex/parse/grammar";
import { startSpeech, type StartSpeech } from "../speech/stream";
import { fakeVoice, turnOf, type FakeVoice } from "../test/speechFakes";
import { TalkControl, type TalkControlProps, type TalkHandle } from "./TalkControl";

const ATLANTIC_FLATBUSH = CORNER_LEXICONS["nyc-atlantic-flatbush"];
const SENTENCE = "a car turning right almost hit me in the crosswalk";

/** The real startSpeech, with the fake microphone and SDK in place of the browser's. */
function startWith(voice: FakeVoice) {
  return (options: StartSpeech) =>
    startSpeech({ ...options, openMic: voice.openMic, loadSdk: async () => voice.sdk });
}

function renderTalk(voice: FakeVoice, props: Partial<TalkControlProps> = {}) {
  const onMovement = vi.fn<TalkControlProps["onMovement"]>();
  const view = render(
    <TalkControl
      corner={ATLANTIC_FLATBUSH}
      keyterms={["Atlantic Avenue", "Flatbush Avenue"]}
      mint={voice.mint}
      onMovement={onMovement}
      start={startWith(voice)}
      {...props}
    />,
  );
  return { onMovement, ...view };
}

async function pressTalk() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Tell what happened" }));
  });
}

function typeAndSubmit(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Type what happened" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
}

describe("TalkControl: voice", () => {
  it("keeps the empty status available to announce a mic error", async () => {
    renderTalk(fakeVoice({ micRefused: true }));
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(status).not.toHaveClass("empty:hidden");
    expect(status).toHaveClass("empty:sr-only");
    await pressTalk();
    await waitFor(() => expect(status).toHaveTextContent(/mic blocked/i));
  });

  it("says where the voice goes before the mic starts, and links to the details", async () => {
    const voice = fakeVoice();
    renderTalk(voice);
    const line = "Your voice goes to AssemblyAI to become words.";
    expect(screen.getByText(line)).toBeVisible();
    expect(screen.getByRole("link", { name: "Where it goes" })).toHaveAttribute(
      "href",
      "/about#words",
    );
    expect(voice.openMic).not.toHaveBeenCalled();
    await pressTalk();
    await waitFor(() => expect(screen.queryByText(line)).toBeNull());
  });

  it("drops the voice line once voice is off", async () => {
    const voice = fakeVoice();
    voice.mint.mockResolvedValue({ ok: false, reason: "PAUSED" });
    renderTalk(voice);
    await pressTalk();
    await screen.findByText("Voice is paused. Type what happened below.");
    expect(screen.queryByText("Your voice goes to AssemblyAI to become words.")).toBeNull();
  });

  it("asks for the microphone only after a press", async () => {
    const voice = fakeVoice();
    renderTalk(voice);
    expect(voice.openMic).not.toHaveBeenCalled();
    await pressTalk();
    expect(voice.openMic).toHaveBeenCalledTimes(1);
  });

  it("shows MIC BLOCKED and the typed box when the microphone is denied, with no mint call", async () => {
    const voice = fakeVoice({ micRefused: true });
    renderTalk(voice);
    await pressTalk();
    const status = await screen.findByRole("status");
    await waitFor(() => expect(within(status).getByText(/mic blocked/i)).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
    expect(voice.mint).not.toHaveBeenCalled();
    expect(voice.connected()).toBe(false);
  });

  it.each(["SPEND_LIMIT", "DAILY_LIMIT"] as const)(
    "falls back to the typed box with one plain sentence when the mint is refused for the daily cap (%s)",
    async (reason) => {
      const voice = fakeVoice();
      voice.mint.mockResolvedValue({ ok: false, reason, retryAfterMs: 60_000 });
      renderTalk(voice);
      await pressTalk();
      expect(
        await screen.findByText("Voice is off for today. Type what happened below."),
      ).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Tell what happened" })).toBeNull();
      expect(voice.connected()).toBe(false);
    },
  );

  it("falls back to the typed box with PAUSED when the pause switch is on", async () => {
    const voice = fakeVoice();
    voice.mint.mockResolvedValue({ ok: false, reason: "PAUSED" });
    renderTalk(voice);
    await pressTalk();
    expect(await screen.findByText("Voice is paused. Type what happened below.")).toBeVisible();
    expect(within(screen.getByRole("status")).getByText(/^paused$/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Tell what happened" })).toBeNull();
  });

  it("with voice off, the start of a new telling is the typed box, not the Big screen button", async () => {
    const voice = fakeVoice();
    voice.mint.mockResolvedValue({ ok: false, reason: "PAUSED" });
    const handle = createRef<TalkHandle>();
    renderTalk(voice, { ref: handle, screenButton: <button type="button">Big screen</button> });
    await pressTalk();
    await screen.findByText("Voice is paused. Type what happened below.");
    act(() => handle.current!.focusStart());
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toHaveFocus();
  });

  it("never sends focus to the typed box while it is hidden for checking the words", async () => {
    const voice = fakeVoice();
    voice.mint.mockResolvedValue({ ok: false, reason: "PAUSED" });
    const handle = createRef<TalkHandle>();
    const props = { ref: handle, screenButton: <button type="button">Big screen</button> };
    const { rerender } = renderTalk(voice, props);
    await pressTalk();
    await screen.findByText("Voice is paused. Type what happened below.");
    rerender(
      <TalkControl
        corner={ATLANTIC_FLATBUSH}
        keyterms={["Atlantic Avenue", "Flatbush Avenue"]}
        mint={voice.mint}
        onMovement={() => {}}
        start={startWith(voice)}
        checking
        {...props}
      />,
    );
    act(() => handle.current!.focusStart());
    expect(screen.getByRole("button", { name: "Big screen" })).toHaveFocus();
  });

  it("with voice on, the start of a new telling is Tell what happened", () => {
    const handle = createRef<TalkHandle>();
    renderTalk(fakeVoice(), {
      ref: handle,
      screenButton: <button type="button">Big screen</button>,
    });
    act(() => handle.current!.focusStart());
    expect(screen.getByRole("button", { name: "Tell what happened" })).toHaveFocus();
  });

  it("shows BUSY and keeps the talk button when too many sessions are open", async () => {
    const voice = fakeVoice();
    voice.mint.mockResolvedValue({ ok: false, reason: "BUSY", retryAfterMs: 20_000 });
    renderTalk(voice);
    await pressTalk();
    await waitFor(() =>
      expect(within(screen.getByRole("status")).getByText(/^busy$/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  });

  it("stops at the end of a turn that says a movement, and reports the grammar's Movement", async () => {
    const voice = fakeVoice();
    const { onMovement } = renderTalk(voice);
    await pressTalk();
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();

    act(() => voice.turn(turnOf(0, "a car turning right", false)));
    expect(screen.getByText("turning")).toBeInTheDocument();
    expect(voice.closes).toHaveLength(0);

    await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
    await waitFor(() => expect(onMovement).toHaveBeenCalledTimes(1));
    expect(voice.closes).toHaveLength(1);

    const [movement, engine, words, heard] = onMovement.mock.calls[0];
    expect(engine).toBe("voice");
    expect(heard).toBe(SENTENCE);
    expect(movement).toEqual(parseFinal(SENTENCE, ATLANTIC_FLATBUSH));
    expect(words?.map((w) => w.text).join(" ")).toBe(SENTENCE);
    expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  });

  it("keeps listening after a turn with no movement, and stops after the second", async () => {
    const voice = fakeVoice();
    const { onMovement } = renderTalk(voice);
    await pressTalk();
    await act(async () => voice.turn(turnOf(0, "so um", true)));
    expect(voice.closes).toHaveLength(0);
    await act(async () => voice.turn(turnOf(1, "it was scary", true)));
    await waitFor(() => expect(voice.closes).toHaveLength(1));
    expect(onMovement).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Say how they moved, like turning right or going straight."),
    ).toBeVisible();
  });

  it("shows SAY WHICH STREET when the words name a street this corner does not have", async () => {
    const voice = fakeVoice();
    const { onMovement } = renderTalk(voice);
    await pressTalk();
    await act(async () =>
      voice.turn(turnOf(0, "a car turning left from Main Street almost hit me", true)),
    );
    const status = await screen.findByRole("status");
    await waitFor(() => expect(within(status).getByText(/say which street/i)).toBeInTheDocument());
    expect(within(status).getByText("Say Atlantic Ave or Flatbush Ave.")).toBeInTheDocument();
    expect(onMovement).not.toHaveBeenCalled();
  });

  it("cancels a start with a second press, so no token is spent", async () => {
    const voice = fakeVoice();
    let grant: (() => void) | undefined;
    voice.openMic.mockImplementation(
      (_onBlock, signal) =>
        new Promise((resolve, reject) => {
          grant = () => resolve({ sampleRate: 48_000, close: async () => {} });
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    renderTalk(voice);
    await pressTalk();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    grant?.();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible(),
    );
    expect(voice.mint).not.toHaveBeenCalled();
  });

  it("opens the typed box when a start fails outright", async () => {
    const voice = fakeVoice();
    const start = vi
      .fn<NonNullable<TalkControlProps["start"]>>()
      .mockRejectedValue(new Error("boom"));
    renderTalk(voice, { start });
    await pressTalk();
    expect(await screen.findByText("Voice could not start. Type it below.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  });
});

describe("TalkControl: typed", () => {
  it("opens the typed box from its own button and moves focus into it", () => {
    renderTalk(fakeVoice());
    expect(screen.queryByRole("textbox", { name: "Type what happened" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Type it" })).toBeNull();
  });

  it("puts the sample in the typed box with one press, then leaves the words to the person", () => {
    const sample =
      "A car on Atlantic turning left onto Flatbush almost hit me while I was walking.";
    const { onMovement } = renderTalk(fakeVoice(), { sample });
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    const box = screen.getByRole("textbox", { name: "Type what happened" });
    // A keyboard press starts on the chip, so the chip's leaving would drop focus to the page.
    const chip = screen.getByRole("button", { name: `Use the sample: ${sample}` });
    chip.focus();
    expect(chip).toHaveFocus();
    fireEvent.click(chip);
    expect(box).toHaveValue(sample);
    // The chip goes once the box has words, and focus stays in the box, not on the body.
    expect(screen.queryByRole("button", { name: /Use the sample/ })).toBeNull();
    expect(box).toHaveFocus();
    // Nothing is drawn until the person presses Draw it.
    expect(onMovement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Draw it" }));
    expect(onMovement).toHaveBeenCalledTimes(1);
    // Emptying the box brings the chip back.
    fireEvent.change(box, { target: { value: "" } });
    expect(screen.getByRole("button", { name: /Use the sample/ })).toBeVisible();
  });

  it("tries the sample in one press: the box shows it, it is drawn, and focus is left to the step", () => {
    const sample =
      "A car on Atlantic turning left onto Flatbush almost hit me while I was walking.";
    const { onMovement } = renderTalk(fakeVoice(), { sample });
    const button = screen.getByRole("button", { name: "Try the sample" });
    button.focus();
    fireEvent.click(button);
    expect(onMovement).toHaveBeenCalledTimes(1);
    expect(onMovement.mock.calls[0][1]).toBe("typed");
    expect(onMovement.mock.calls[0][3]).toBe(sample);
    const box = screen.getByRole("textbox", { name: "Type what happened" });
    expect(box).toHaveValue(sample);
    // The step that opens next (a street or a turn) takes focus; the box does not.
    expect(box).not.toHaveFocus();
    // With the box open, the box's own controls take over.
    expect(screen.queryByRole("button", { name: "Try the sample" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Type it" })).toBeNull();
  });

  it("offers no Try the sample without a sample, or once the box is open", () => {
    const { unmount } = renderTalk(fakeVoice());
    expect(screen.queryByRole("button", { name: "Try the sample" })).toBeNull();
    unmount();
    renderTalk(fakeVoice(), { sample: "A car on Atlantic turning left onto Flatbush." });
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(screen.queryByRole("button", { name: "Try the sample" })).toBeNull();
  });

  it("shows no sample chip when there is no sample", () => {
    renderTalk(fakeVoice());
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(screen.queryByRole("button", { name: /Use the sample/ })).toBeNull();
  });

  it("keeps the typed box open after a typed account that does not land", () => {
    const voice = fakeVoice({ micRefused: true });
    renderTalk(voice);
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    typeAndSubmit("it was scary");
    expect(
      screen.getByText("Say how they moved, like turning right or going straight."),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Type what happened" })).toBeVisible();
  });

  it("gives the same Movement the grammar gives for the typed sentence", () => {
    const voice = fakeVoice();
    const { onMovement } = renderTalk(voice);
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    typeAndSubmit(SENTENCE);
    expect(onMovement).toHaveBeenCalledTimes(1);
    const [movement, engine, words, heard] = onMovement.mock.calls[0];
    expect(movement).toEqual(parseFinal(SENTENCE, ATLANTIC_FLATBUSH));
    expect(engine).toBe("typed");
    expect(words).toBeUndefined();
    expect(heard).toBe(SENTENCE);
    expect(voice.openMic).not.toHaveBeenCalled();
    expect(voice.mint).not.toHaveBeenCalled();
  });

  it("gives the voice path and the typed path the same Movement for the same sentence", async () => {
    const voice = fakeVoice();
    const { onMovement } = renderTalk(voice);
    await pressTalk();
    await act(async () => voice.turn(turnOf(0, SENTENCE, true)));
    await waitFor(() => expect(onMovement).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    typeAndSubmit(SENTENCE);
    expect(onMovement).toHaveBeenCalledTimes(2);
    expect(onMovement.mock.calls[1][0]).toEqual(onMovement.mock.calls[0][0]);
    expect(onMovement.mock.calls.map((c) => c[1])).toEqual(["voice", "typed"]);
  });

  it("shows SAY WHICH STREET for a typed street the corner lacks", () => {
    const { onMovement } = renderTalk(fakeVoice());
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    typeAndSubmit("a car turning left from Main Street almost hit me");
    expect(within(screen.getByRole("status")).getByText(/say which street/i)).toBeInTheDocument();
    expect(onMovement).not.toHaveBeenCalled();
  });

  it("does not submit an empty box", () => {
    const { onMovement } = renderTalk(fakeVoice());
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(screen.getByRole("button", { name: "Draw it" })).toBeDisabled();
    typeAndSubmit("   ");
    expect(onMovement).not.toHaveBeenCalled();
  });
});

describe("TalkControl: stamps from the server", () => {
  it("shows MATCH with the count on file", () => {
    renderTalk(fakeVoice(), { stamp: { kind: "MATCH", count: 112 } });
    const status = screen.getByRole("status");
    expect(within(status).getByText(/^match$/i)).toBeInTheDocument();
    expect(within(status).getByText("Same way as 112 on file")).toBeInTheDocument();
  });

  it("shows FIRST HERE", () => {
    renderTalk(fakeVoice(), { stamp: { kind: "FIRST_HERE" } });
    expect(within(screen.getByRole("status")).getByText(/first here/i)).toBeInTheDocument();
  });
});

describe("TalkControl: loop pieces", () => {
  it("says MATCH against near-miss reports where the corner's records carry no movement", () => {
    renderTalk(fakeVoice(), { stamp: { kind: "MATCH", count: 3, basis: "neighbours" } });
    expect(
      within(screen.getByRole("status")).getByText("Same way as 3 near-miss reports"),
    ).toBeVisible();
  });

  it("marks each lit word with the part of the arrow it moved", async () => {
    const voice = fakeVoice();
    renderTalk(voice, { segments: new Map([[2, "turn" as const]]) });
    await pressTalk();
    act(() => voice.turn(turnOf(0, "a car turning right", false)));
    expect(screen.getByText("turning")).toHaveAttribute("data-segment", "turn");
  });

  it("shows the other ways in beside its own buttons", () => {
    renderTalk(fakeVoice(), { actions: <button type="button">Tap it</button> });
    expect(screen.getByRole("button", { name: "Tap it" })).toBeVisible();
  });
});

describe("TalkControl: switching input", () => {
  it("a typed account stops the voice session, and a late voice turn changes nothing", async () => {
    const voice = fakeVoice();
    const micClose = vi.fn(async () => {});
    voice.openMic.mockImplementation(async () => ({ sampleRate: 48_000, close: micClose }));
    const onPartial = vi.fn<NonNullable<TalkControlProps["onPartial"]>>();
    const { onMovement } = renderTalk(voice, { onPartial });
    await pressTalk();
    act(() => voice.turn(turnOf(0, "a car", false)));
    expect(onPartial).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    act(() => {
      typeAndSubmit(SENTENCE);
      // A turn the socket was already sending, delivered during the shutdown.
      voice.turn(turnOf(0, "a car turning left almost hit me", true));
    });
    await waitFor(() => expect(micClose).toHaveBeenCalledTimes(1));
    expect(voice.closes).toHaveLength(1);
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onMovement).toHaveBeenCalledTimes(1);
    expect(onMovement.mock.calls[0][1]).toBe("typed");
    expect(screen.getByRole("button", { name: "Tell what happened" })).toBeVisible();
  });
});

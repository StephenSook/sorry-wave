import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { scrub } from "../../convex/parse/scrub";
import { ConsentSheet, type ConsentSheetProps } from "./ConsentSheet";
import { CONSENT_VERSION } from "./consent";

const ATLANTIC_FLATBUSH = CORNER_LEXICONS["nyc-atlantic-flatbush"];
const HEARD = "Maria Lopez saw a car turning right almost hit me in the crosswalk";

/** The sheet's words: the scrub runs in slices, so they can come a moment after it opens. */
function words() {
  return screen.findByRole("group", { name: "Kept" });
}

async function renderSheet(props: Partial<ConsentSheetProps> = {}) {
  const onConfirm = vi.fn<ConsentSheetProps["onConfirm"]>();
  const onCancel = vi.fn();
  render(
    <ConsentSheet
      heard={HEARD}
      kind="public"
      matchesArrow={(reading) => reading.movement === "RIGHT"}
      corner={ATLANTIC_FLATBUSH}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  await words();
  return { onConfirm, onCancel };
}

function keptRegion() {
  return screen.getByRole("group", { name: "Kept" });
}

describe("ConsentSheet scroll", () => {
  it("scrolls its top into view when it opens and when new words arrive, not on a removal", async () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      const props = {
        kind: "public" as const,
        matchesArrow: (reading: { movement: string }) => reading.movement === "RIGHT",
        corner: ATLANTIC_FLATBUSH,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      };
      const { rerender } = render(<ConsentSheet heard={HEARD} {...props} />);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled).toHaveBeenLastCalledWith({ block: "start" });
      expect(scrolled.mock.contexts[0]).toBe(
        screen.getByRole("region", { name: "Check your words" }),
      );

      await words();
      fireEvent.click(within(keptRegion()).getAllByRole("button")[1]);
      expect(scrolled).toHaveBeenCalledTimes(1);

      rerender(<ConsentSheet heard="a car turning right almost hit me" {...props} />);
      await screen.findByRole("button", { name: "Remove car" });
      expect(scrolled).toHaveBeenCalledTimes(2);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("runs a given reveal when it opens and again once the words are checked, not on a removal", async () => {
    const reveal = vi.fn();
    render(
      <ConsentSheet
        heard={HEARD}
        kind="public"
        matchesArrow={(reading: { movement: string }) => reading.movement === "RIGHT"}
        corner={ATLANTIC_FLATBUSH}
        onConfirm={vi.fn()}
        reveal={reveal}
      />,
    );
    const card = screen.getByRole("region", { name: "Check your words" });
    await words();
    expect(reveal.mock.calls).toEqual([[card], [card]]);
    fireEvent.click(within(keptRegion()).getAllByRole("button")[1]);
    expect(reveal).toHaveBeenCalledTimes(2);
  });
});

describe("ConsentSheet", () => {
  it("shows the exact text that will be saved, after the scrub", async () => {
    await renderSheet();
    const expected = scrub(HEARD, { corner: ATLANTIC_FLATBUSH }).kept;
    expect(expected.startsWith("[name]")).toBe(true);
    expect(
      within(keptRegion())
        .getAllByRole("button")
        .map((b) => b.textContent)
        .join(" "),
    ).toBe(expected);
    expect(keptRegion().querySelector("del")).toHaveTextContent("Maria Lopez");
    expect(screen.queryByRole("group", { name: "Heard" })).toBeNull();
  });

  it("gives one editing instruction and the audio policy", async () => {
    await renderSheet();
    expect(screen.getByText("Tap any word to remove it before saving.")).toBeVisible();
    expect(screen.getByText("We don't store your audio.")).toBeVisible();
    expect(screen.queryByText(/^(heard|kept)$/i)).toBeNull();
    expect(screen.queryByText(/train/i)).toBeNull();
  });

  it("labels each manual removal for screen readers until Undo", async () => {
    await renderSheet();
    const kept = within(keptRegion());
    for (const word of ["almost", "crosswalk"]) {
      fireEvent.click(kept.getByRole("button", { name: "Remove " + word }));
      const strike = kept.getByText(word, { selector: "del" });
      expect(strike.nextElementSibling).toHaveClass("sr-only");
      expect(strike.nextElementSibling).toHaveTextContent(/^\(removed\)$/);
    }
    expect(kept.getAllByText("(removed)")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Undo: put back crosswalk" }));
    expect(kept.getAllByText("(removed)")).toHaveLength(1);
    expect(kept.getByRole("button", { name: "Remove crosswalk" })).toBeEnabled();
  });

  it("removes a tapped word from the text passed to onConfirm", async () => {
    const { onConfirm } = await renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    expect(within(keptRegion()).queryByRole("button", { name: "Remove crosswalk" })).toBeNull();
    expect(within(keptRegion()).getByText("crosswalk").tagName).toBe("DEL");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [text] = onConfirm.mock.calls[0];
    expect(text).toBe("[name] saw a car turning right almost hit me in the");
    expect(text).not.toMatch(/crosswalk/);
  });

  it("calls nothing until Save is pressed", async () => {
    const { onConfirm, onCancel } = await renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove saw" }));
    fireEvent.click(screen.getByRole("button", { name: /undo/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show it on the public corner" }));
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove me" }));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Don't save" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("puts the last removed word back with Undo", async () => {
    const { onConfirm } = await renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo: put back crosswalk" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][0]).toBe(scrub(HEARD, { corner: ATLANTIC_FLATBUSH }).kept);
  });

  it("passes the consent with the person's corner choice, words kept and no training disclosure", async () => {
    const { onConfirm } = await renderSheet();
    const box = screen.getByRole("checkbox", { name: "Show it on the public corner" });
    expect(box).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][1]).toEqual({
      publicCorner: false,
      storeWords: true,
      trainingDisclosed: false,
      version: CONSENT_VERSION,
    });
  });

  it("passes publicCorner true when the box is ticked", async () => {
    const { onConfirm } = await renderSheet();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show it on the public corner" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][1].publicCorner).toBe(true);
  });

  it("in a judge room, says the story stays out of the public count", async () => {
    const { onConfirm } = await renderSheet({ kind: "judge" });
    expect(screen.queryByText("Show it on the public corner")).toBeNull();
    const box = screen.getByRole("checkbox", {
      name: "Share it in the judge room, outside the public count",
    });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][1].publicCorner).toBe(true);
  });

  it("saves once, however many times Save is pressed", async () => {
    const { onConfirm } = await renderSheet();
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
  });

  it("will not save words that no longer say how they moved", async () => {
    const { onConfirm } = await renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove turning" }));
    expect(screen.getByText("These words no longer match the arrow.")).toBeVisible();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("lets the person save when the words as scrubbed already disagree with the arrow", async () => {
    // The scrub can take words the arrow was drawn from (a verb read as a name). The person
    // removed nothing, so nothing they did can hold Save back.
    const { onConfirm } = await renderSheet({ matchesArrow: () => false });
    expect(screen.queryByText("These words no longer match the arrow.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("starts over when the heard text changes", async () => {
    const onConfirm = vi.fn<ConsentSheetProps["onConfirm"]>();
    const { rerender } = render(
      <ConsentSheet
        kind="public"
        heard={HEARD}
        matchesArrow={(reading) => reading.movement === "RIGHT"}
        corner={ATLANTIC_FLATBUSH}
        onConfirm={onConfirm}
      />,
    );
    await words();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    const next = "a bus turning left almost hit me on Flatbush";
    rerender(
      <ConsentSheet
        kind="public"
        heard={next}
        matchesArrow={(reading) => reading.movement === "LEFT"}
        corner={ATLANTIC_FLATBUSH}
        onConfirm={onConfirm}
      />,
    );
    await screen.findByRole("button", { name: "Remove bus" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][0]).toBe(scrub(next, { corner: ATLANTIC_FLATBUSH }).kept);
  });

  it("says it is checking, shows none of the words and holds Save until the scrub is done", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // Each reading of the clock moves it 10 ms, so each slice of the scrub runs one step.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
    try {
      const onConfirm = vi.fn<ConsentSheetProps["onConfirm"]>();
      render(
        <ConsentSheet
          kind="public"
          heard={HEARD}
          matchesArrow={(reading) => reading.movement === "RIGHT"}
          corner={ATLANTIC_FLATBUSH}
          onConfirm={onConfirm}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent("Checking your words.");
      expect(screen.queryByRole("group", { name: "Kept" })).toBeNull();
      expect(screen.queryByText(/Maria|Lopez|crosswalk/)).toBeNull();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(onConfirm).not.toHaveBeenCalled();

      act(() => vi.runAllTimers());
      expect(screen.queryByText("Checking your words.")).toBeNull();
      expect(save).toBeEnabled();
      fireEvent.click(save);
      expect(onConfirm.mock.calls[0][0]).toBe(scrub(HEARD, { corner: ATLANTIC_FLATBUSH }).kept);
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });
});
